import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import {
  classifySeniority,
  extractMinYearsExperience,
} from './posting-classifier.util';

/** Postings classified per batch. */
export const POSTING_BACKFILL_BATCH_SIZE = 500;

/**
 * Fills `job_postings.seniority` and `min_years_experience` of postings
 * stored before they existed (contract 2.2). New and re-found postings get
 * both on every upsert (`listingToPostingData`), so `seniority IS NULL`
 * means "not classified yet".
 *
 * Runs once on application bootstrap, in the background: startup does not
 * wait for it and a failure is only logged. Skipped when
 * `NODE_ENV === 'test'` or `JOBS_POSTING_BACKFILL_DISABLED === 'true'`.
 */
@Injectable()
export class PostingBackfillService implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  onApplicationBootstrap(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.JOBS_POSTING_BACKFILL_DISABLED === 'true'
    ) {
      return;
    }
    void this.backfill();
  }

  /**
   * Classifies every unclassified posting, {@link POSTING_BACKFILL_BATCH_SIZE}
   * at a time (select id, title and description; compute; one UPDATE per
   * batch), until none remain. A row an upsert classified in the meantime is
   * left as the upsert wrote it. Logs the count, or the failure instead of
   * throwing.
   *
   * @returns How many postings were classified, or `null` when it failed
   */
  async backfill(): Promise<number | null> {
    let classified = 0;
    try {
      for (;;) {
        const rows = await this.prisma.jobPosting.findMany({
          where: { seniority: null },
          select: { id: true, title: true, description: true },
          orderBy: { id: 'asc' },
          take: POSTING_BACKFILL_BATCH_SIZE,
        });
        if (rows.length === 0) {
          break;
        }

        const ids = rows.map((row) => row.id);
        const seniorities = rows.map((row) => classifySeniority(row.title));
        const years = rows.map((row) =>
          extractMinYearsExperience(`${row.title}\n${row.description}`),
        );
        const updated = await this.prisma.$executeRaw`
          UPDATE "user_content"."job_postings" AS p
          SET seniority = derived.seniority,
              min_years_experience = derived.years
          FROM unnest(${ids}::text[], ${seniorities}::text[], ${years}::int[])
            AS derived(id, seniority, years)
          WHERE p.id = derived.id
            AND p.seniority IS NULL
        `;
        classified += updated;
        // A batch that changed nothing was classified by upserts meanwhile;
        // stopping there also rules out looping on rows that never update.
        if (rows.length < POSTING_BACKFILL_BATCH_SIZE || updated === 0) {
          break;
        }
      }
      this.logger.log(
        `Posting seniority backfill: classified ${classified} posting(s)`,
      );
      return classified;
    } catch (error) {
      this.logger.error(
        `Posting seniority backfill failed after ${classified} posting(s): ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }
}
