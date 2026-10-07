import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, SavedJob } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { JobListingDto } from '../../dto/job-listing.dto';
import {
  jobKey,
  JobMatchResultRow,
  MappableJobListing,
  matchResultRowToDto,
  toJobListingDto,
} from '../../dto/job.mappers';
import {
  jobNotFoundError,
  jobsHttpError,
  mapJobsError,
} from '../../dto/jobs-http-errors';
import { JobSearchService } from '../../shared/services/job-search.service';
import type { JobRef } from '../../types/job-search.types';
import type { JobListing } from '../../types/job.types';
import { SavedJobDto } from './dto/saved-responses.dto';

/** Most saved jobs one user may keep (contract `SAVED_JOBS_LIMIT`). */
export const MAX_SAVED_JOBS = 200;

/** `JobMatchResult` columns needed to build a wire match score. */
const MATCH_RESULT_SELECT = {
  source: true,
  external_job_id: true,
  overall: true,
  score: true,
  fit_insight: true,
  scored_at: true,
} satisfies Prisma.JobMatchResultSelect;

/**
 * Jobs a user bookmarked, each with a listing snapshot (provider listings
 * are ephemeral, assumption A4).
 *
 * Identity of a saved job: `resolveJobs` may return a merged listing whose
 * own `(source, id)` differs from the ref the client sent (deduplication
 * keeps one provider's listing). The row and its snapshot are stored under
 * the listing's OWN pair, which is also what search results show and what
 * `SavedJob.source`/`jobId` return, so unsaving with the pair the user sees
 * always works. Unsave additionally removes rows stored under any other pair
 * the listing cache knows for the same job (the ref itself, the merged
 * listing's own pair and its `sourceIds`), so a client that kept the ref it
 * posted can unsave with it too while that listing is cached.
 *
 * The limit is checked before an insert, so it is a soft cap under
 * concurrent saves, which is enough for a UI quota.
 */
@Injectable()
export class SavedJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobSearchService: JobSearchService,
  ) {}

  /**
   * The user's saved jobs, most recently saved first, each with the user's
   * stored match score when one exists.
   */
  async list(userId: string): Promise<SavedJobDto[]> {
    const rows = await this.prisma.savedJob.findMany({
      where: { auth0_user_id: userId },
      orderBy: { saved_at: 'desc' },
    });
    if (rows.length === 0) {
      return [];
    }

    const matchRows = await this.prisma.jobMatchResult.findMany({
      where: {
        auth0_user_id: userId,
        external_job_id: {
          in: [...new Set(rows.map((row) => row.external_job_id))],
        },
      },
      select: MATCH_RESULT_SELECT,
    });
    const matches = new Map<string, JobMatchResultRow>(
      matchRows.map((match) => [
        jobKey(match.source, match.external_job_id),
        match,
      ]),
    );

    return rows.map((row) =>
      toSavedJobDto(
        row,
        matches.get(jobKey(row.source, row.external_job_id)) ?? null,
      ),
    );
  }

  /**
   * Resolves the job (listing cache, then provider) and upserts its snapshot
   * with the full description. Saving a job that is already saved refreshes
   * the snapshot and keeps `savedAt`, so the call is idempotent.
   *
   * @throws 404 `JOB_NOT_FOUND` when the ref cannot be resolved (unknown
   * source, unknown job, or the provider call failed).
   * @throws 409 `SAVED_JOBS_LIMIT` when this would insert the 201st row.
   * @throws 429 `PROVIDER_BUDGET_EXCEEDED` when a provider lookup is needed
   * and the user's provider budget is spent.
   */
  async save(userId: string, ref: JobRef): Promise<SavedJobDto> {
    let found: JobListing[];
    try {
      ({ found } = await this.jobSearchService.resolveJobs([ref], { userId }));
    } catch (error) {
      throw mapJobsError(error);
    }
    const listing = found[0];
    if (!listing) {
      throw jobNotFoundError();
    }

    const snapshot = toJobListingDto(listing, { snippet: false });
    const where: Prisma.SavedJobWhereUniqueInput = {
      auth0_user_id_source_external_job_id: {
        auth0_user_id: userId,
        source: snapshot.source,
        external_job_id: snapshot.id,
      },
    };

    const existing = await this.prisma.savedJob.findUnique({
      where,
      select: { id: true },
    });
    if (!existing) {
      const count = await this.prisma.savedJob.count({
        where: { auth0_user_id: userId },
      });
      if (count >= MAX_SAVED_JOBS) {
        throw jobsHttpError(
          'SAVED_JOBS_LIMIT',
          HttpStatus.CONFLICT,
          `You can keep at most ${MAX_SAVED_JOBS} saved jobs. Remove one to save another.`,
          { maxSavedJobs: MAX_SAVED_JOBS },
        );
      }
    }

    const jobSnapshot = snapshot as unknown as Prisma.InputJsonObject;
    const row = await this.prisma.savedJob.upsert({
      where,
      create: {
        auth0_user_id: userId,
        source: snapshot.source,
        external_job_id: snapshot.id,
        job_snapshot: jobSnapshot,
      },
      update: { job_snapshot: jobSnapshot },
    });

    const match = await this.prisma.jobMatchResult.findUnique({
      where: {
        auth0_user_id_source_external_job_id: {
          auth0_user_id: userId,
          source: row.source,
          external_job_id: row.external_job_id,
        },
      },
      select: MATCH_RESULT_SELECT,
    });

    return toSavedJobDto(row, match);
  }

  /**
   * Removes the job from the user's saved jobs. Idempotent: unsaving a job
   * that is not saved is a no-op. Makes no provider call.
   */
  async unsave(userId: string, ref: JobRef): Promise<void> {
    const pairs = new Map<string, Prisma.SavedJobWhereInput>();
    const addPair = (source: string, jobId: string): void => {
      pairs.set(jobKey(source, jobId), {
        source,
        external_job_id: jobId,
      });
    };

    addPair(ref.source, ref.jobId);
    const { found } = await this.jobSearchService.resolveJobs([ref], {
      allowProviderFetch: false,
    });
    const listing = found[0];
    if (listing) {
      addPair(listing.source, listing.id);
      for (const [source, id] of Object.entries(listing.sourceIds ?? {})) {
        if (typeof id === 'string' && id) {
          addPair(source, id);
        }
      }
    }

    await this.prisma.savedJob.deleteMany({
      where: { auth0_user_id: userId, OR: [...pairs.values()] },
    });
  }
}

/**
 * Row to wire `SavedJob`. The row's `source` and `external_job_id` columns
 * are authoritative for the snapshot's identity, and the snapshot is
 * re-normalized through `toJobListingDto` so older snapshots get the current
 * shape.
 */
function toSavedJobDto(
  row: SavedJob,
  match: JobMatchResultRow | null,
): SavedJobDto {
  return {
    id: row.id,
    source: row.source,
    jobId: row.external_job_id,
    job: toSnapshotDto(row),
    savedAt: row.saved_at.toISOString(),
    match: match ? matchResultRowToDto(match) : null,
  };
}

function toSnapshotDto(row: SavedJob): JobListingDto {
  const stored =
    typeof row.job_snapshot === 'object' &&
    row.job_snapshot !== null &&
    !Array.isArray(row.job_snapshot)
      ? row.job_snapshot
      : {};
  const listing = {
    ...stored,
    id: row.external_job_id,
    source: row.source,
  } as unknown as MappableJobListing;
  return toJobListingDto(listing, { snippet: false });
}
