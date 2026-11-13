import { Injectable } from '@nestjs/common';
import { JobPosting, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import type { JobListing } from '../../types/job.types';
import { BOARD_SITES } from '../boards/board-sites';
import { ExchangeRatesService } from '../currency/exchange-rates.service';
import {
  DEDUP_COLUMNS,
  type DedupRow,
  PostingData,
  listingToPostingData,
  normalizeSource,
  postingKey,
  postingToListing,
} from './posting.mapper';
import { seenSinceWhere } from './posting-seen';
import { MANUAL_POSTING_SOURCE } from './posting.constants';

/** How long a pasted posting is left alone before the cleanup may delete it. */
const MANUAL_GRACE_MS = 60 * 60 * 1000;

/**
 * Shared, public posting data (`job_postings`, no user id).
 *
 * Every provider result is upserted here, keyed by `(source, external_id)`,
 * so the dashboard and the public detail page read postings from the DB
 * instead of calling a provider again.
 */
@Injectable()
export class JobPostingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly rates: ExchangeRatesService,
  ) {}

  /**
   * Upserts provider listings in one transaction and returns their rows, one
   * per distinct `(source, external_id)` in first-seen input order.
   *
   * Every provider column is overwritten, `last_seen_at` becomes `seenAt` and
   * `first_seen_at` is kept. The USD salary columns are converted with the
   * current exchange rates ({@link ExchangeRatesService.toUsd}). Listings without a source or id are skipped.
   * Rows are written in key order, so two concurrent upserts of overlapping
   * listings lock them in the same order and cannot deadlock.
   *
   * A unique violation means a parallel upsert inserted one of the rows
   * first; the transaction rolled back, so it is run once more and takes the
   * update path for that row.
   *
   * @param listings - Listings straight from a provider.
   * @param seenAt - When the provider returned them. Default now.
   */
  async upsertListings(
    listings: JobListing[],
    seenAt: Date = new Date(),
  ): Promise<JobPosting[]> {
    const byKey = new Map<string, PostingData>();
    const toUsd = (amount: number | null, currency: string | null) =>
      this.rates.toUsd(amount, currency);
    for (const listing of listings ?? []) {
      const data = listing
        ? listingToPostingData(listing, seenAt, toUsd)
        : null;
      if (!data) {
        continue;
      }
      if (
        data.salary_min === null &&
        data.salary_max === null &&
        [listing.salaryMin, listing.salaryMax].some(
          (amount) => typeof amount === 'number' && Number.isFinite(amount),
        )
      ) {
        this.logger.debug(
          `Salary dropped (implausible or out of range): ${data.source} ${data.external_id} (${String(listing.salaryMin)} to ${String(listing.salaryMax)} ${listing.salaryCurrency ?? ''} a year)`,
        );
      }
      const key = postingKey(data.source, data.external_id);
      if (!byKey.has(key)) {
        byKey.set(key, data);
      }
    }
    if (byKey.size === 0) {
      return [];
    }

    const writes = [...byKey.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const upsertAll = () =>
      this.prisma.$transaction(
        writes.map(([, data]) => {
          const { source, external_id, ...columns } = data;
          return this.prisma.jobPosting.upsert({
            where: { source_external_id: { source, external_id } },
            create: data,
            update: columns,
          });
        }),
      );

    let rows: JobPosting[];
    try {
      rows = await upsertAll();
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      this.logger.warn(
        `Posting upsert raced a parallel insert; retrying ${writes.length} row(s) once`,
      );
      rows = await upsertAll();
    }

    const rowByKey = new Map(
      rows.map((row) => [postingKey(row.source, row.external_id), row]),
    );
    return [...byKey.keys()]
      .map((key) => rowByKey.get(key))
      .filter((row): row is JobPosting => !!row);
  }

  /**
   * Rows for these posting ids, one per distinct id in first-seen input
   * order. Unknown ids are skipped.
   */
  async findByIds(ids: string[]): Promise<JobPosting[]> {
    const unique = [...new Set(ids ?? [])];
    if (unique.length === 0) {
      return [];
    }
    const rows = await this.prisma.jobPosting.findMany({
      where: { id: { in: unique } },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return unique
      .map((id) => byId.get(id))
      .filter((row): row is JobPosting => !!row);
  }

  /**
   * The {@link DEDUP_COLUMNS} of these posting ids, in no particular
   * order; unknown ids are skipped.
   */
  async findDedupRows(ids: string[]): Promise<DedupRow[]> {
    const unique = [...new Set(ids ?? [])];
    if (unique.length === 0) {
      return [];
    }
    return this.prisma.jobPosting.findMany({
      where: { id: { in: unique } },
      select: DEDUP_COLUMNS,
    });
  }

  /**
   * Deletes postings not seen since `date` ({@link seenSinceWhere}) that no
   * board lists (a listed posting stays, however long ago its board was
   * read) and no user's feed holds (no `user_job_states` row); returns how
   * many.
   *
   * A closed posting of a board site is never deleted here, however long
   * unseen (an unchanged board job is never rewritten): the board index
   * job's prune owns it, a day after closing, inside its write queue with
   * lock-then-recheck, so a board batch reopening it never meets a delete.
   *
   * A posting the user pasted ({@link MANUAL_POSTING_SOURCE}) is deleted
   * once no user's feed holds it and it was last seen over an hour ago:
   * only its user ever had a state row for it, so no one can reach it
   * again. The hour keeps a paste whose state row is not written yet (the
   * posting is inserted first). One an application still links to stays to
   * the date rule.
   */
  async deleteUnusedSeenBefore(date: Date): Promise<number> {
    const { count } = await this.prisma.jobPosting.deleteMany({
      where: {
        OR: [
          {
            NOT: [
              seenSinceWhere(date),
              { source: { in: [...BOARD_SITES] }, expires_at: { not: null } },
            ],
          },
          {
            source: MANUAL_POSTING_SOURCE,
            applications: { none: {} },
            last_seen_at: { lt: new Date(Date.now() - MANUAL_GRACE_MS) },
          },
        ],
        board_listings: { none: {} },
        user_states: { none: {} },
      },
    });
    return count;
  }

  /** The posting a provider issued `externalId` for, or `null`. */
  findBySourceExternalId(
    source: string,
    externalId: string,
  ): Promise<JobPosting | null> {
    return this.prisma.jobPosting.findUnique({
      where: {
        source_external_id: {
          source: normalizeSource(source),
          external_id: externalId,
        },
      },
    });
  }

  /** A stored posting as a domain listing; see {@link postingToListing}. */
  postingToListing(row: JobPosting): JobListing {
    return postingToListing(row);
  }
}

/** Prisma `P2002`: a unique constraint rejected the write. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
