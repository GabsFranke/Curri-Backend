import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { matchWordSet } from '../providers/feed-search.util';
import {
  classifySeniority,
  extractMinYearsExperience,
} from './posting-classifier.util';

/** Postings derived per batch. */
export const POSTING_BACKFILL_BATCH_SIZE = 500;

/** A posting the backfill derives ({@link underivedPostingsQuery}). */
interface UnderivedRow {
  id: string;
  title: string;
  description: string;
}

/**
 * The next `limit` postings after `afterId` (in id order) with a derived
 * column not set yet. Its condition is exactly the predicate of
 * `job_postings_underived_idx`, so the check at startup, when nothing is
 * left, is one probe of an empty index.
 */
export function underivedPostingsQuery(
  afterId: string,
  limit: number,
): Prisma.Sql {
  return Prisma.sql`
    SELECT id, title, description
    FROM "user_content"."job_postings"
    WHERE (seniority IS NULL OR search_words IS NULL) AND id > ${afterId}
    ORDER BY id
    LIMIT ${limit}
  `;
}

/**
 * Fills the derived columns of postings stored before they existed:
 * `seniority` and `min_years_experience` (contract 2.2), and
 * `search_words`. New and re-found postings get all of them on every
 * write (`listingToPostingData`), so `seniority IS NULL OR search_words
 * IS NULL` means "not derived yet" (`min_years_experience` is null for
 * every posting without a figure, so it is never part of the condition).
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
   * Derives every underived posting, {@link POSTING_BACKFILL_BATCH_SIZE} at
   * a time paged by id ({@link underivedPostingsQuery}; compute; one UPDATE
   * per batch), until a batch comes back short. Only the missing values are
   * set: a set seniority or set words are kept, and the years are set with
   * the seniority (kept when already set). A row a write derived in the
   * meantime is left as it is. `updated_at` is not touched, so the board
   * index job does not take a backfilled row for a search's write. Logs
   * the count, or the failure instead of throwing.
   *
   * @returns How many postings were derived, or `null` when it failed
   */
  async backfill(): Promise<number | null> {
    let derived = 0;
    let after = '';
    try {
      for (;;) {
        const rows = await this.prisma.$queryRaw<UnderivedRow[]>(
          underivedPostingsQuery(after, POSTING_BACKFILL_BATCH_SIZE),
        );
        if (rows.length === 0) {
          break;
        }

        const values = rows.map((row) => ({
          id: row.id,
          seniority: classifySeniority(row.title),
          years: extractMinYearsExperience(`${row.title}\n${row.description}`),
          search_words: [...matchWordSet(row.title)],
        }));
        derived += await this.prisma.$executeRaw`
          UPDATE "user_content"."job_postings" AS p
          SET seniority = COALESCE(p.seniority, d.seniority),
              min_years_experience = CASE WHEN p.seniority IS NULL
                THEN COALESCE(p.min_years_experience, d.years)
                ELSE p.min_years_experience END,
              search_words = COALESCE(p.search_words, d.search_words)
          FROM jsonb_to_recordset(${JSON.stringify(values)}::jsonb)
            AS d(id text, seniority text, years int, search_words text[])
          WHERE p.id = d.id
            AND (p.seniority IS NULL OR p.search_words IS NULL)
        `;
        after = rows[rows.length - 1].id;
        if (rows.length < POSTING_BACKFILL_BATCH_SIZE) {
          break;
        }
      }
      this.logger.log(`Posting backfill: derived ${derived} posting(s)`);
      return derived;
    } catch (error) {
      this.logger.error(
        `Posting backfill failed after ${derived} posting(s): ${error instanceof Error ? error.message : 'Unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }
}
