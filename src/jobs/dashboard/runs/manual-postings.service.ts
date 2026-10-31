import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import {
  accountNotFoundError,
  jobsHttpError,
  profileEmptyError,
} from '../../dto/jobs-http-errors';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { MANUAL_POSTING_SOURCE } from '../../shared/postings/posting.constants';
import { PROFILE_SECTIONS_REQUIRED } from '../core/jobs-dashboard.constants';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { scoreOutdatedReason } from '../feed/feed-query.builder';
import { JobsUserStateService } from '../jobs-user-state.service';
import type { ManualPostingScoreResponseDto } from './dto/runs.dto';
import { MatchRunsService } from './match-runs.service';

/**
 * Most pasted postings one user may keep (409 `MANUAL_POSTINGS_LIMIT` past
 * it). Pasting a text already stored for the user reuses its posting, so
 * that is never refused.
 */
export const MAX_MANUAL_POSTINGS = 500;

/** A job the user pasted, as validated by `ScoreManualPostingRequestDto`. */
export interface ManualPostingInput {
  title?: string;
  company?: string;
  /** Cleaned and length-checked (200 to 12000 characters). */
  description: string;
  url?: string;
  /** false stores the posting and its state row but queues no score. */
  score?: boolean;
}

/**
 * The `external_id` of a pasted posting: a SHA-256 of the user id and the
 * description, so the same user pasting the same text again reuses the
 * posting, and two users pasting the same text never share one.
 */
export function manualPostingExternalId(
  userId: string,
  description: string,
): string {
  return createHash('sha256').update(`${userId}\n${description}`).digest('hex');
}

/**
 * Scoring a job the user pasted on the New CV page
 * (`POST postings/manual`). The job is stored as a posting of source
 * {@link MANUAL_POSTING_SOURCE} with a complete description, saved in the
 * user's job states, and scored through the per-card Score
 * ({@link MatchRunsService.scoreCard}), so free scores, the cost
 * reservation, settlement and the stored result are the card's. Only the
 * user who pasted it has a state row for it, and every posting route
 * starts from that row, so no one else can read or score it. Unsaving it
 * (`DELETE postings/:postingId/save`) deletes that row unless the user
 * applied to it or tailored a CV for it, and the posting cleanup then
 * deletes the posting.
 */
@Injectable()
export class ManualPostingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postings: JobPostingsService,
    private readonly matchRuns: MatchRunsService,
    private readonly userState: JobsUserStateService,
    private readonly fingerprints: ProfileFingerprintService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setContext(ManualPostingsService.name);
  }

  /**
   * Checks the account, the profile and the cap first, so a paste that
   * cannot be scored writes nothing. Then stores (or reuses, by
   * {@link manualPostingExternalId}) the pasted posting, overwriting its
   * title, company and link with the latest paste; marks it saved for the
   * user (kept when already saved); then scores it as the card's Score
   * does and answers the same. A posting the user pasted before whose
   * score is current ({@link hasCurrentScore}) is not scored again: the
   * answer has no run, and nothing is queued or charged. The same when the
   * input says `score: false`: it stops once the posting and the state row
   * are written. When the score is refused (any 4xx), a state row this paste inserted is deleted again,
   * with the posting.
   *
   * @throws 404 `ACCOUNT_NOT_FOUND`, 422 `PROFILE_EMPTY` and 409
   *   `MANUAL_POSTINGS_LIMIT` before any write
   * @throws everything `POST postings/:postingId/score` throws (402, 409
   *   `MATCH_QUEUE_FULL`); a posting the user had pasted before keeps its
   *   saved state
   */
  async score(
    userId: string,
    input: ManualPostingInput,
  ): Promise<ManualPostingScoreResponseDto> {
    const externalId = manualPostingExternalId(userId, input.description);
    await this.assertCanPaste(userId, externalId);
    const [posting] = await this.postings.upsertListings([
      {
        id: externalId,
        source: MANUAL_POSTING_SOURCE,
        title: input.title ?? '',
        company: input.company ?? '',
        description: input.description,
        descriptionComplete: true,
        url: input.url ?? '',
        location: '',
        // Unknown: a pasted job carries no posting date.
        postedDate: new Date(Number.NaN),
      },
    ]);
    if (!posting) {
      throw new Error(`The pasted posting of user ${userId} was not stored`);
    }
    const inserted = await this.saveForUser(userId, posting.id);
    if (input.score === false) {
      return { postingId: posting.id, scoring: null, run: null };
    }
    if (!inserted && (await this.hasCurrentScore(userId, posting.id))) {
      return { postingId: posting.id, scoring: null, run: null };
    }
    try {
      return await this.matchRuns.scoreCard(userId, posting.id);
    } catch (error) {
      if (inserted && isRefusal(error)) {
        await this.discard(userId, posting.id);
      }
      throw error;
    }
  }

  /**
   * What the card's Score would refuse first, and the cap, read before
   * any write.
   *
   * @throws 404 `ACCOUNT_NOT_FOUND` when the user has no account row
   * @throws 422 `PROFILE_EMPTY` when the profile has no filled section
   * @throws 409 `MANUAL_POSTINGS_LIMIT` when the user keeps
   *   {@link MAX_MANUAL_POSTINGS} pasted postings and this text is not one
   */
  private async assertCanPaste(
    userId: string,
    externalId: string,
  ): Promise<void> {
    const pasted = (
      posting: Prisma.JobPostingWhereInput = {},
    ): Prisma.UserJobStateWhereInput => ({
      auth0_user_id: userId,
      posting: { source: MANUAL_POSTING_SOURCE, ...posting },
    });
    const [account, sectionsFilled, kept] = await Promise.all([
      this.prisma.appUser.findUnique({
        where: { auth0_user_id: userId },
        select: { auth0_user_id: true },
      }),
      this.userState.countFilledSections(userId),
      this.prisma.userJobState.count({ where: pasted() }),
    ]);
    if (!account) {
      throw accountNotFoundError();
    }
    if (sectionsFilled < PROFILE_SECTIONS_REQUIRED) {
      throw profileEmptyError();
    }
    if (
      kept >= MAX_MANUAL_POSTINGS &&
      (await this.prisma.userJobState.count({
        where: pasted({ external_id: externalId }),
      })) === 0
    ) {
      throw jobsHttpError(
        'MANUAL_POSTINGS_LIMIT',
        HttpStatus.CONFLICT,
        `You can keep at most ${MAX_MANUAL_POSTINGS} pasted jobs. Unsave one to paste another.`,
        { maxPostings: MAX_MANUAL_POSTINGS },
      );
    }
  }

  /**
   * Whether the user's state row for the posting holds a score that is not
   * outdated ({@link scoreOutdatedReason}: the same content, scorer and
   * profile), so scoring it again would spend a free score or credit on
   * the same answer.
   */
  private async hasCurrentScore(
    userId: string,
    postingId: string,
  ): Promise<boolean> {
    const state = await this.prisma.userJobState.findUnique({
      where: {
        auth0_user_id_posting_id: {
          auth0_user_id: userId,
          posting_id: postingId,
        },
      },
      select: {
        match_score: true,
        match_scored_at: true,
        match_profile_fingerprint: true,
        match_content_hash: true,
        match_scorer_version: true,
        custom_description: true,
        posting: {
          select: {
            title: true,
            company: true,
            content_hash: true,
            source: true,
            external_id: true,
          },
        },
      },
    });
    if (!state || state.match_score === null || !state.match_scored_at) {
      return false;
    }
    const fingerprint = await this.fingerprints.compute(userId);
    return scoreOutdatedReason(state, { fingerprint }) === null;
  }

  /**
   * Deletes the user's state row for a pasted posting whose score was
   * refused, then the posting when no state row holds it. A failure is
   * logged, so the refusal still reaches the user. If the first delete
   * fails, nothing is deleted and the state row keeps holding the posting,
   * which the posting cleanup leaves alone while any state row holds it; if
   * only the second fails, the cleanup removes the orphaned posting later.
   */
  private async discard(userId: string, postingId: string): Promise<void> {
    try {
      await this.prisma.userJobState.deleteMany({
        where: { auth0_user_id: userId, posting_id: postingId },
      });
      await this.prisma.jobPosting.deleteMany({
        where: {
          id: postingId,
          source: MANUAL_POSTING_SOURCE,
          user_states: { none: {} },
        },
      });
    } catch (error) {
      this.logger.warn({
        message: `Could not delete the refused pasted posting ${postingId} of user ${userId}: ${error instanceof Error ? error.message : String(error)}`,
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }

  /**
   * The user's state row for the posting, saved: inserted saved and found
   * now, or an existing row's `saved_at` set when it is null. One
   * statement, so two pastes at once never collide.
   *
   * @returns whether the row was inserted (false: it existed)
   */
  private async saveForUser(
    userId: string,
    postingId: string,
  ): Promise<boolean> {
    // Prisma binds a Date as timestamptz; the columns hold UTC timestamps.
    const now = Prisma.sql`${new Date()}::timestamptz AT TIME ZONE 'UTC'`;
    // xmax is 0 on a row the INSERT made, and set on one the UPDATE wrote.
    const rows = await this.prisma.$queryRaw<Array<{ inserted: boolean }>>`
      INSERT INTO "user_content"."user_job_states" AS s
        (id, auth0_user_id, posting_id, saved_at, first_found_at,
         last_found_at, created_at, updated_at)
      VALUES (${randomUUID()}, ${userId}, ${postingId}, ${now}, ${now},
              ${now}, ${now}, ${now})
      ON CONFLICT (auth0_user_id, posting_id) DO UPDATE
      SET saved_at = COALESCE(s.saved_at, EXCLUDED.saved_at),
          updated_at = EXCLUDED.updated_at
      RETURNING (s.xmax = 0) AS inserted
    `;
    return rows[0]?.inserted === true;
  }
}

/**
 * A score refused with a 4xx (402, 404, 409, 422): thrown before the queue
 * changed, or inside the lock's transaction, which rolls it back.
 */
function isRefusal(error: unknown): boolean {
  if (!(error instanceof HttpException)) {
    return false;
  }
  const status = error.getStatus();
  return status >= 400 && status < 500;
}
