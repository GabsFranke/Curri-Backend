import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { LoggerService } from '../../../logger/logger.service';
import { PrismaService } from '../../../database/prisma.service';
import {
  CachedJobRequirements,
  ExtractedRequirements,
  SeniorityLevel,
} from '../types/job-requirements.types';

/**
 * Extracted requirements are reused for 30 days. Older rows count as a miss,
 * so the next extraction re-runs and `set` refreshes the row.
 */
export const REQUIREMENTS_TTL_DAYS = 30;

/**
 * `modelUsed` marker of a keyword-fallback extraction. Fallbacks are no
 * longer cached; a row with this marker (cached before that) is a miss.
 */
export const KEYWORD_FALLBACK_MODEL = 'keyword-fallback';

const DAY_MS = 24 * 60 * 60 * 1000;

function mapToDomain(row: {
  id: string;
  job_hash: string;
  must_have_skills: string[];
  nice_to_have_skills: string[];
  min_years_experience: number;
  seniority_level: string;
  domain: string;
  role_category: string;
  confidence: number;
  extracted_at: Date;
  model_used: string;
  created_at: Date;
  updated_at: Date;
}): CachedJobRequirements {
  return {
    id: row.id,
    jobHash: row.job_hash,
    requirements: {
      mustHaveSkills: row.must_have_skills,
      niceToHaveSkills: row.nice_to_have_skills,
      minYearsExperience: row.min_years_experience,
      seniorityLevel: row.seniority_level as SeniorityLevel,
      domain: row.domain,
      roleCategory: row.role_category,
      confidence: row.confidence,
      extractedAt: new Date(row.extracted_at),
      modelUsed: row.model_used,
    },
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/** Rows extracted before this instant are expired. */
function expiryCutoff(): Date {
  return new Date(Date.now() - REQUIREMENTS_TTL_DAYS * DAY_MS);
}

/** Options of the cache reads. */
export interface CacheReadOptions {
  /**
   * Also serve rows older than {@link REQUIREMENTS_TTL_DAYS}: a refresh
   * rescores content already extracted, and its requirements do not change
   * with age.
   */
  anyAge?: boolean;
}

@Injectable()
export class JobCacheService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.logger.log('JobCacheService initialized');
  }

  /**
   * Cached requirements for one job hash, or `null` on a miss. A row older
   * than {@link REQUIREMENTS_TTL_DAYS} is a miss unless `options.anyAge`.
   * Lookup errors are logged and treated as a miss.
   */
  async getByHash(
    jobHash: string,
    options: CacheReadOptions = {},
  ): Promise<CachedJobRequirements | null> {
    try {
      const row = await this.prisma.jobRequirementsCache.findUnique({
        where: { job_hash: jobHash },
      });

      if (!row) {
        this.logger.log(
          `Cache miss for job hash: ${jobHash.substring(0, 16)}...`,
        );
        return null;
      }

      if (!options.anyAge && row.extracted_at < expiryCutoff()) {
        this.logger.log(
          `Cache entry expired for job hash: ${jobHash.substring(0, 16)}...`,
        );
        return null;
      }

      this.logger.log(`Cache hit for job hash: ${jobHash.substring(0, 16)}...`);
      return mapToDomain(row);
    } catch (error) {
      this.logger.error(
        `Failed to retrieve from cache for hash ${jobHash}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return null;
    }
  }

  /**
   * Batch lookup in one query, through `client` (a caller's transaction,
   * for example one holding a lock) or the pool. The map holds only fresh
   * rows (any age with `options.anyAge`), keyed by job hash; expired and
   * unknown hashes are absent. Lookup errors are logged; through the pool
   * they yield an empty map (every hash is a miss), through a transaction
   * they are rethrown (the failed statement aborted it, so its next
   * statement would fail anyway).
   */
  async getByHashes(
    jobHashes: string[],
    client?: Prisma.TransactionClient,
    options: CacheReadOptions = {},
  ): Promise<Map<string, CachedJobRequirements>> {
    const unique = [...new Set(jobHashes.filter((hash) => !!hash))];
    const found = new Map<string, CachedJobRequirements>();

    if (unique.length === 0) {
      return found;
    }

    try {
      const rows = await (client ?? this.prisma).jobRequirementsCache.findMany({
        where: {
          job_hash: { in: unique },
          ...(options.anyAge ? {} : { extracted_at: { gte: expiryCutoff() } }),
        },
      });

      for (const row of rows) {
        found.set(row.job_hash, mapToDomain(row));
      }

      this.logger.log(
        `Batch cache lookup: ${found.size}/${unique.length} job hashes hit`,
      );
      return found;
    } catch (error) {
      this.logger.error(
        `Failed batch cache lookup for ${unique.length} job hashes: ${(error as Error).message}`,
        (error as Error).stack,
      );
      if (client) {
        throw error;
      }
      return found;
    }
  }

  /**
   * Upserts extracted requirements. Both branches stamp `extracted_at` with
   * the current time, so rewriting an expired row makes it fresh again.
   */
  async set(
    jobHash: string,
    requirements: ExtractedRequirements,
  ): Promise<CachedJobRequirements> {
    const extractedAt = new Date();

    try {
      const row = await this.prisma.jobRequirementsCache.upsert({
        where: { job_hash: jobHash },
        update: {
          must_have_skills: requirements.mustHaveSkills,
          nice_to_have_skills: requirements.niceToHaveSkills,
          min_years_experience: requirements.minYearsExperience,
          seniority_level: requirements.seniorityLevel,
          domain: requirements.domain,
          role_category: requirements.roleCategory,
          confidence: requirements.confidence,
          model_used: requirements.modelUsed,
          extracted_at: extractedAt,
        },
        create: {
          job_hash: jobHash,
          must_have_skills: requirements.mustHaveSkills,
          nice_to_have_skills: requirements.niceToHaveSkills,
          min_years_experience: requirements.minYearsExperience,
          seniority_level: requirements.seniorityLevel,
          domain: requirements.domain,
          role_category: requirements.roleCategory,
          confidence: requirements.confidence,
          model_used: requirements.modelUsed,
          extracted_at: extractedAt,
        },
      });

      this.logger.log(
        `Cached requirements for job hash: ${jobHash.substring(0, 16)}...`,
      );
      return mapToDomain(row);
    } catch (error) {
      this.logger.error(
        `Failed to cache requirements for hash ${jobHash}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      throw error;
    }
  }

  /**
   * Deletes rows older than {@link REQUIREMENTS_TTL_DAYS} that no stored
   * score still needs: a row whose hash is some user's
   * `user_job_states.match_content_hash` is kept, because a refresh of that
   * score reads it at any age and never extracts.
   *
   * Housekeeping only: expired rows are already ignored on read, so skipping
   * this never serves stale data.
   *
   * @returns The number of deleted rows
   */
  async cleanExpired(): Promise<number> {
    const count = await this.prisma.$executeRaw`
      DELETE FROM "user_content"."job_requirements_cache" c
      WHERE c.extracted_at < ${expiryCutoff()}::timestamptz AT TIME ZONE 'UTC'
        AND NOT EXISTS (
          SELECT 1 FROM "user_content"."user_job_states" s
          WHERE s.match_content_hash = c.job_hash
        )
    `;
    this.logger.log(`Removed ${count} expired job requirement cache entries`);
    return count;
  }
}
