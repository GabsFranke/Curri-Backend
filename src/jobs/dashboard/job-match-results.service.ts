import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { JobMatchScoreDto } from '../dto/job-match-score.dto';
import { jobKey, matchResultRowToDto } from '../dto/job.mappers';
import type { JobMatchScore } from '../shared/matching/matching.types';
import type { JobRef } from '../types/job-search.types';

/**
 * Per-user stored match scores (`JobMatchResult`), so a reload shows earlier
 * scores without re-running (and re-billing) the match. One row per user and
 * job; scoring the job again overwrites it.
 */
@Injectable()
export class JobMatchResultsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Upserts one row per match in a single transaction.
   *
   * @param jobHashes - requirements-cache hash per `jobKey(source, jobId)`
   * @param scoredAt - stored as `scored_at` on every row
   */
  async upsertMany(
    userId: string,
    matches: JobMatchScore[],
    jobHashes: Map<string, string>,
    scoredAt: Date,
  ): Promise<void> {
    if (matches.length === 0) {
      return;
    }

    await this.prisma.$transaction(
      matches.map((match) => {
        const values = {
          job_hash: jobHashes.get(jobKey(match.source, match.jobId)) ?? '',
          overall: Math.round(match.overall),
          score: toStoredScore(match),
          fit_insight: match.fitInsight,
          scored_at: scoredAt,
        };
        return this.prisma.jobMatchResult.upsert({
          where: {
            auth0_user_id_source_external_job_id: {
              auth0_user_id: userId,
              source: match.source,
              external_job_id: match.jobId,
            },
          },
          create: {
            auth0_user_id: userId,
            source: match.source,
            external_job_id: match.jobId,
            ...values,
          },
          update: values,
        });
      }),
    );
  }

  /**
   * Stored scores of the given jobs, keyed by `jobKey(source, jobId)`. One
   * query; refs without a stored row are absent from the map.
   */
  async getForJobs(
    userId: string,
    refs: JobRef[],
  ): Promise<Map<string, JobMatchScoreDto>> {
    const wanted = new Set(refs.map((ref) => jobKey(ref.source, ref.jobId)));
    const found = new Map<string, JobMatchScoreDto>();
    if (wanted.size === 0) {
      return found;
    }

    const rows = await this.prisma.jobMatchResult.findMany({
      where: {
        auth0_user_id: userId,
        external_job_id: { in: [...new Set(refs.map((ref) => ref.jobId))] },
      },
      select: {
        source: true,
        external_job_id: true,
        overall: true,
        score: true,
        fit_insight: true,
        scored_at: true,
      },
    });

    for (const row of rows) {
      const key = jobKey(row.source, row.external_job_id);
      if (wanted.has(key)) {
        found.set(key, matchResultRowToDto(row));
      }
    }
    return found;
  }
}

/** The domain score as stored in the `score` JSON column. */
function toStoredScore(match: JobMatchScore): Prisma.InputJsonObject {
  return {
    jobId: match.jobId,
    source: match.source,
    jobTitle: match.jobTitle,
    company: match.company,
    overall: match.overall,
    mustHaveSkills: match.mustHaveSkills,
    niceToHaveSkills: match.niceToHaveSkills,
    experience: match.experience,
    domain: match.domain,
    roleFit: match.roleFit,
    matchedMustHaveSkills: match.matchedMustHaveSkills,
    missingMustHaveSkills: match.missingMustHaveSkills,
    matchedNiceToHaveSkills: match.matchedNiceToHaveSkills,
    missingNiceToHaveSkills: match.missingNiceToHaveSkills,
    fitInsight: match.fitInsight,
  };
}
