import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { toJobStateDto } from '../../dto/job.mappers';
import { jobNotFoundError } from '../../dto/jobs-http-errors';
import { MANUAL_POSTING_SOURCE } from '../../shared/postings/posting.constants';
import { JobStateResponseDto } from './dto/feed.dto';

/** The user timestamps the state routes set and clear. */
type StateTimestamp = 'seen_at' | 'saved_at' | 'hidden_at' | 'applied_at';

/** A state with no score: every match field cleared. */
const NO_MATCH = {
  match_overall: null,
  match_tier: null,
  match_score: Prisma.DbNull,
  match_scored_at: null,
  match_profile_fingerprint: null,
  match_content_hash: null,
  match_scorer_version: null,
} satisfies Prisma.UserJobStateUpdateManyMutationInput;

/**
 * The user's own marks on a posting of their feed (contract 3.4 state
 * mutations). Every mutation is idempotent: setting keeps the first time,
 * clearing an unset mark changes nothing. Each returns the full state, or
 * 404 `JOB_NOT_FOUND` when the user has no state row for the posting, so a
 * user can only act on postings in their own feed.
 */
@Injectable()
export class JobStatesService {
  constructor(private readonly prisma: PrismaService) {}

  /** `POST postings/:postingId/seen` (opening the detail drawer). */
  markSeen(userId: string, postingId: string): Promise<JobStateResponseDto> {
    return this.setOnce(userId, postingId, 'seen_at');
  }

  /** `POST postings/:postingId/save`. */
  save(userId: string, postingId: string): Promise<JobStateResponseDto> {
    return this.setOnce(userId, postingId, 'saved_at');
  }

  /**
   * `DELETE postings/:postingId/save`. Unsaving a posting the user pasted
   * ({@link MANUAL_POSTING_SOURCE}) removes it: no list shows a pasted
   * posting, so its state row is deleted (the answer is the state as
   * unsaved) unless the user applied to it or tailored a CV for it, and
   * the posting cleanup then deletes the posting.
   */
  async unsave(
    userId: string,
    postingId: string,
  ): Promise<JobStateResponseDto> {
    const state = await this.clear(userId, postingId, 'saved_at');
    await this.prisma.userJobState.deleteMany({
      where: {
        auth0_user_id: userId,
        posting_id: postingId,
        saved_at: null,
        applied_at: null,
        tailored_cv_id: null,
        posting: { source: MANUAL_POSTING_SOURCE },
      },
    });
    return state;
  }

  /** `POST postings/:postingId/hide`. */
  hide(userId: string, postingId: string): Promise<JobStateResponseDto> {
    return this.setOnce(userId, postingId, 'hidden_at');
  }

  /** `DELETE postings/:postingId/hide`. */
  unhide(userId: string, postingId: string): Promise<JobStateResponseDto> {
    return this.clear(userId, postingId, 'hidden_at');
  }

  /** `POST postings/:postingId/applied`. */
  markApplied(userId: string, postingId: string): Promise<JobStateResponseDto> {
    return this.setOnce(userId, postingId, 'applied_at');
  }

  /** `DELETE postings/:postingId/applied`. */
  unmarkApplied(
    userId: string,
    postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.clear(userId, postingId, 'applied_at');
  }

  /**
   * `PUT postings/:postingId/description`: stores the full description the
   * user pasted (already cleaned and length-checked by the DTO), replacing
   * an earlier one.
   */
  async setCustomDescription(
    userId: string,
    postingId: string,
    text: string,
  ): Promise<JobStateResponseDto> {
    await this.prisma.userJobState.updateMany({
      where: { auth0_user_id: userId, posting_id: postingId },
      data: {
        custom_description: text,
        custom_description_updated_at: new Date(),
      },
    });
    return this.readState(userId, postingId);
  }

  /**
   * `DELETE postings/:postingId/description` (idempotent). For a posting
   * that is only the source's short excerpt (`description_complete`
   * false), the same write also clears the score: it came from the text
   * that is gone, and the job can no longer be scored. A posting with a
   * complete description keeps its score, which shows as outdated (its
   * content hash changed).
   */
  async clearCustomDescription(
    userId: string,
    postingId: string,
  ): Promise<JobStateResponseDto> {
    const where: Prisma.UserJobStateWhereInput = {
      auth0_user_id: userId,
      posting_id: postingId,
      custom_description_updated_at: { not: null },
    };
    const cleared = {
      custom_description: null,
      custom_description_updated_at: null,
    } satisfies Prisma.UserJobStateUpdateManyMutationInput;
    const excerpt = await this.prisma.userJobState.updateMany({
      where: { AND: [where, { posting: { description_complete: false } }] },
      data: { ...cleared, ...NO_MATCH },
    });
    if (excerpt.count === 0) {
      await this.prisma.userJobState.updateMany({ where, data: cleared });
    }
    return this.readState(userId, postingId);
  }

  /** Sets `field` to now only while it is null, then reads the state back. */
  private async setOnce(
    userId: string,
    postingId: string,
    field: StateTimestamp,
  ): Promise<JobStateResponseDto> {
    const where: Prisma.UserJobStateWhereInput = {
      auth0_user_id: userId,
      posting_id: postingId,
    };
    where[field] = null;
    const data: Prisma.UserJobStateUpdateManyMutationInput = {};
    data[field] = new Date();

    await this.prisma.userJobState.updateMany({ where, data });
    return this.readState(userId, postingId);
  }

  /** Sets `field` to null when it is set, then reads the state back. */
  private async clear(
    userId: string,
    postingId: string,
    field: StateTimestamp,
  ): Promise<JobStateResponseDto> {
    const where: Prisma.UserJobStateWhereInput = {
      auth0_user_id: userId,
      posting_id: postingId,
    };
    where[field] = { not: null };
    const data: Prisma.UserJobStateUpdateManyMutationInput = {};
    data[field] = null;

    await this.prisma.userJobState.updateMany({ where, data });
    return this.readState(userId, postingId);
  }

  private async readState(
    userId: string,
    postingId: string,
  ): Promise<JobStateResponseDto> {
    const row = await this.prisma.userJobState.findUnique({
      where: {
        auth0_user_id_posting_id: {
          auth0_user_id: userId,
          posting_id: postingId,
        },
      },
      select: {
        first_found_at: true,
        last_found_at: true,
        seen_at: true,
        saved_at: true,
        hidden_at: true,
        applied_at: true,
        tailored_cv_id: true,
        custom_description_updated_at: true,
      },
    });
    if (!row) {
      throw jobNotFoundError();
    }

    const cvExists =
      row.tailored_cv_id !== null &&
      (await this.prisma.cvMetadata.count({
        where: { id: row.tailored_cv_id, auth0_user_id: userId },
      })) > 0;
    return { postingId, state: toJobStateDto(row, cvExists) };
  }
}
