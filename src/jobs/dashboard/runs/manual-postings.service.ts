import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../database/prisma.service';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { MANUAL_POSTING_SOURCE } from '../../shared/postings/posting.constants';
import type { PostingScoreResponseDto } from './dto/runs.dto';
import { MatchRunsService } from './match-runs.service';

/** A job the user pasted, as validated by `ScoreManualPostingRequestDto`. */
export interface ManualPostingInput {
  title?: string;
  company?: string;
  /** Cleaned and length-checked (200 to 12000 characters). */
  description: string;
  url?: string;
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
 * starts from that row, so no one else can read or score it.
 */
@Injectable()
export class ManualPostingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postings: JobPostingsService,
    private readonly matchRuns: MatchRunsService,
  ) {}

  /**
   * Stores (or reuses, by {@link manualPostingExternalId}) the pasted
   * posting, overwriting its title, company and link with the latest
   * paste; marks it saved for the user (kept when already saved); then
   * scores it as the card's Score does and answers the same.
   *
   * @throws everything `POST postings/:postingId/score` throws (402, 404
   *   `ACCOUNT_NOT_FOUND`, 409 `MATCH_QUEUE_FULL`, 422 `PROFILE_EMPTY`);
   *   the posting and its saved state stay, and pasting the same text
   *   again reuses them
   */
  async score(
    userId: string,
    input: ManualPostingInput,
  ): Promise<PostingScoreResponseDto> {
    const [posting] = await this.postings.upsertListings([
      {
        id: manualPostingExternalId(userId, input.description),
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
    await this.saveForUser(userId, posting.id);
    return this.matchRuns.scoreCard(userId, posting.id);
  }

  /**
   * The user's state row for the posting, saved: inserted saved and found
   * now, or an existing row's `saved_at` set when it is null. One
   * statement, so two pastes at once never collide.
   */
  private async saveForUser(userId: string, postingId: string): Promise<void> {
    // Prisma binds a Date as timestamptz; the columns hold UTC timestamps.
    const now = Prisma.sql`${new Date()}::timestamptz AT TIME ZONE 'UTC'`;
    await this.prisma.$executeRaw`
      INSERT INTO "user_content"."user_job_states" AS s
        (id, auth0_user_id, posting_id, saved_at, first_found_at,
         last_found_at, created_at, updated_at)
      VALUES (${randomUUID()}, ${userId}, ${postingId}, ${now}, ${now},
              ${now}, ${now}, ${now})
      ON CONFLICT (auth0_user_id, posting_id) DO UPDATE
      SET saved_at = COALESCE(s.saved_at, EXCLUDED.saved_at),
          updated_at = EXCLUDED.updated_at
    `;
  }
}
