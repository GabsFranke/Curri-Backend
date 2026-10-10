import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import {
  AUTO_SCORE_MAX_LIMIT_CENTS,
  AUTO_SCORE_MIN_LIMIT_CENTS,
  MAX_JOBS_PER_RUN,
} from '../core/jobs-dashboard.constants';
import { JobsUserStateService } from '../jobs-user-state.service';
import { MatchRunSettlementService } from '../runs/match-run-settlement.service';
import {
  PutScoreSettingsRequestDto,
  PutScoreSettingsResponseDto,
  ScoreSettingsDto,
} from './dto/score-settings.dto';
import { type ScoreSettings, toScoreSettings } from './score-settings.util';

/** The settings columns these routes read. */
const SCORE_SETTINGS_SELECT = {
  auto_score: true,
  auto_score_limit_cents: true,
  score_settings_updated_at: true,
} as const;

/**
 * `GET`/`PUT dashboard/jobs/score-settings`: auto-score and its per-search
 * limit. Writes run under the billed-operation lock, so they are
 * serialized with the auto-score enqueue of a search run (which re-reads
 * them under the same lock).
 */
@Injectable()
export class ScoreSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userState: JobsUserStateService,
    private readonly settlement: MatchRunSettlementService,
  ) {}

  /** The user's settings; the defaults when none were saved. */
  async get(userId: string): Promise<ScoreSettingsDto> {
    const row = await this.prisma.jobsUserSettings.findUnique({
      where: { auth0_user_id: userId },
      select: SCORE_SETTINGS_SELECT,
    });
    return toDto(toScoreSettings(row));
  }

  /**
   * Saves the fields sent (an absent one keeps its value) and stamps
   * `score_settings_updated_at`. It is not a draft change, so the row's
   * `updated_at` is kept (a never-saved draft stays reported as never
   * saved). With `autoScore: false`, the queued paid auto-score runs are
   * cancelled (`AUTO_SCORE_OFF`) in the same transaction and recorded as
   * charged 0 after it commits; a running one finishes, and free ones
   * (the free match) stay.
   *
   * @throws 400 when neither field is sent (`null` counts as not sent)
   */
  async put(
    userId: string,
    request: PutScoreSettingsRequestDto,
  ): Promise<PutScoreSettingsResponseDto> {
    if (request.autoScore == null && request.limitCents == null) {
      throw new BadRequestException('Send autoScore or limitCents.');
    }
    const saved = await this.userState.withBilledOperationLock(
      userId,
      async (tx) => {
        const row = await tx.jobsUserSettings.findUniqueOrThrow({
          where: { auth0_user_id: userId },
        });
        const updated = await tx.jobsUserSettings.update({
          where: { auth0_user_id: userId },
          data: {
            auto_score: request.autoScore ?? row.auto_score,
            auto_score_limit_cents:
              request.limitCents ?? row.auto_score_limit_cents,
            score_settings_updated_at: new Date(),
            updated_at: row.updated_at,
          },
          select: SCORE_SETTINGS_SELECT,
        });

        const cancelled: string[] = [];
        if (!updated.auto_score) {
          const queued = await tx.jobMatchRun.findMany({
            where: {
              auth0_user_id: userId,
              status: 'queued',
              origin: 'auto',
              free: false,
            },
            select: { id: true },
          });
          for (const { id } of queued) {
            const won = await tx.jobMatchRun.updateMany({
              where: { id, status: 'queued' },
              data: {
                status: 'cancelled',
                error: 'AUTO_SCORE_OFF',
                finished_at: new Date(),
              },
            });
            if (won.count === 1) {
              cancelled.push(id);
            }
          }
        }
        return { settings: toScoreSettings(updated), cancelled };
      },
    );

    for (const id of saved.cancelled) {
      await this.settlement.settleEnded({ id, free: false });
    }
    return { ...toDto(saved.settings), cancelledRunIds: saved.cancelled };
  }
}

function toDto(settings: ScoreSettings): ScoreSettingsDto {
  return {
    autoScore: settings.autoScore,
    limitCents: settings.limitCents,
    minLimitCents: AUTO_SCORE_MIN_LIMIT_CENTS,
    maxLimitCents: AUTO_SCORE_MAX_LIMIT_CENTS,
    maxJobsPerSearch: MAX_JOBS_PER_RUN,
    updatedAt: settings.updatedAt?.toISOString() ?? null,
  };
}
