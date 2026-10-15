import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { type BoardJobRow, boardJobRow, storableText } from './board-job-row';
import {
  type BoardReadOutcome,
  type BoardScheduleState,
  type BoardStatus,
  boardAfterRead,
  boardClaim,
} from './board-schedule';
import type { BoardSite } from './board-sites';
import { boardSlugKey } from './board-url.util';
import type {
  BoardJobInput,
  BoardRead,
  BoardRef,
  DescriptionTarget,
  StoredBoardJob,
} from './readers/board-reader';

/**
 * Reads of a board in a row that do not list a job before it is closed:
 * absorbs SmartRecruiters offset-paging skips and one-off short answers.
 */
export const BOARD_CLOSE_AFTER_MISSES = 2;

/** Rows per board write statement. */
export const BOARD_JOB_WRITE_BATCH = 500;

/** Descriptions fetched, then written in one transaction, at a time. */
export const BOARD_DESCRIPTION_BATCH = 20;

/** What one board write did ({@link BoardJobsStore.writeBoardRead}). */
export interface BoardWriteResult {
  /** The board's status after the read. */
  status: BoardStatus;
  /** Jobs the read listed. */
  listed: number;
  /** Jobs new to the index. */
  added: number;
  /** Stored jobs written again (changed, missed before, or described). */
  rewritten: number;
  /** Jobs closed: not listed by two reads in a row. */
  closed: number;
  /** Listed jobs another board stored first (left to it). */
  shared: number;
}

/** A fetched or failed description ({@link BoardJobsStore.writeDescriptions}). */
export type DescriptionOutcome =
  | { id: string; description: string; url?: string }
  | { id: string; failed: true };

/** Undescribed jobs of a site ({@link BoardJobsStore.undescribed}). */
export interface UndescribedCount {
  waiting: number;
  /** Of them, posted since the cutoff or undated. */
  recent: number;
}

/** The schedule columns of a board, and its name source. */
interface BoardStateRow extends BoardScheduleState {
  company_name_source: string | null;
}

const UTC_NOW = Prisma.sql`now() AT TIME ZONE 'UTC'`;

/**
 * The board index's job storage (`board_jobs`) and the board writes of
 * the refresher: claims, read results, failures, descriptions and the
 * end of a site's pass. Every write takes the caller's transaction, which
 * starts with the lease guard ({@link BoardWriteQueue}); reads use the
 * pool.
 *
 * A board read is written in one transaction: its jobs are upserted in
 * batches of {@link BOARD_JOB_WRITE_BATCH}; a stored job is written again
 * only when its listing hash changed, a new description differs from the
 * stored one, it had missed a read, or its description had failed (an
 * equal text sent again is no change), so an unchanged job costs no
 * write. A job another board stored first is left alone (shared
 * SmartRecruiters postings). Every job of the board the read did not list
 * misses a read; at {@link BOARD_CLOSE_AFTER_MISSES} it is deleted and its
 * posting, if any, expires now ("May be closed"). Every listed job's
 * posting is seen now and no longer expired. A 404 or an empty read lists
 * nothing.
 *
 * Raw inserts supply what Prisma would (`id`, `updated_at`) and set
 * `first_seen_at` themselves; every raw update sets `updated_at`. Columns
 * without a time zone are written as `now() AT TIME ZONE 'UTC'`, whatever
 * the session's time zone.
 */
@Injectable()
export class BoardJobsStore {
  constructor(private readonly prisma: PrismaService) {}

  /** What the index keeps of each job of a board, by external id. */
  async storedJobs(boardId: string): Promise<Map<string, StoredBoardJob>> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        external_id: string;
        source_updated_at: Date | null;
        description_source_updated_at: Date | null;
        described: boolean;
        office_names: string[] | null;
      }>
    >`
      SELECT external_id, source_updated_at, description_source_updated_at,
             description IS NOT NULL AS described, office_names
      FROM "user_content"."board_jobs"
      WHERE board_id = ${boardId}
    `;
    return new Map(
      rows.map((row) => [
        row.external_id,
        {
          sourceUpdatedAt: row.source_updated_at,
          descriptionSourceUpdatedAt: row.description_source_updated_at,
          described: row.described,
          officeNames: row.office_names ?? [],
        },
      ]),
    );
  }

  /**
   * Claims a board before its first request ({@link boardClaim}): one more
   * unfinished read and the next read one interval on, so a read that
   * brings the process down does not put the board first in line again.
   *
   * @returns false when the board no longer exists
   */
  async claim(
    tx: Prisma.TransactionClient,
    boardId: string,
    now: Date,
  ): Promise<boolean> {
    const state = await this.lockBoard(tx, boardId);
    if (!state) {
      return false;
    }
    const claim = boardClaim(state, now);
    await tx.$executeRaw`
      UPDATE "user_content"."company_boards"
      SET read_started_at = ${claim.read_started_at}::timestamptz,
          unfinished_reads = ${claim.unfinished_reads},
          next_refresh_at = ${claim.next_refresh_at}::timestamptz,
          updated_at = ${UTC_NOW}
      WHERE id = ${boardId}
    `;
    return true;
  }

  /**
   * Undoes the claim of a board whose read stopped without an answer
   * (the stop time or SIGTERM): it is not counted as unfinished, and is
   * due again from when it was claimed.
   */
  async releaseClaim(
    tx: Prisma.TransactionClient,
    boardId: string,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE "user_content"."company_boards"
      SET unfinished_reads = GREATEST(unfinished_reads - 1, 0),
          next_refresh_at = COALESCE(read_started_at, next_refresh_at),
          updated_at = ${UTC_NOW}
      WHERE id = ${boardId}
    `;
  }

  /**
   * Writes one read of a board, as described on the class, and the
   * board's state after it ({@link boardAfterRead}); a company name from
   * the feed replaces one made from a link or the slug.
   */
  async writeBoardRead(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    boardId: string,
    read: BoardRead,
    now: Date,
  ): Promise<BoardWriteResult> {
    const state = await this.lockBoard(tx, boardId);
    // Ids as stored (boardJobRow), so a feed's id matches its row.
    const unique = new Map<string, BoardJobInput>();
    for (const job of read.jobs) {
      const id = storableText(job.listing.id);
      if (!unique.has(id)) {
        unique.set(id, job);
      }
    }
    const listed = [...new Set(read.listedIds.map(storableText))];
    const rows = [...unique.values()].map(boardJobRow);
    let added = 0;
    let rewritten = 0;
    for (let start = 0; start < rows.length; start += BOARD_JOB_WRITE_BATCH) {
      const written = await this.upsertBatch(
        tx,
        site,
        boardId,
        rows.slice(start, start + BOARD_JOB_WRITE_BATCH),
      );
      added += written.filter((row) => row.inserted).length;
      rewritten += written.filter((row) => !row.inserted).length;
    }

    const failed = [...unique.entries()]
      .filter(([, job]) => job.descriptionFailed)
      .map(([id]) => id);
    if (failed.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."board_jobs"
        SET description_failed_at = now(),
            description_failures = description_failures + 1,
            updated_at = ${UTC_NOW}
        WHERE board_id = ${boardId} AND external_id = ANY(${failed}::text[])
      `;
    }

    await tx.$executeRaw`
      UPDATE "user_content"."board_jobs"
      SET missed_reads = missed_reads + 1, updated_at = ${UTC_NOW}
      WHERE board_id = ${boardId} AND external_id <> ALL(${listed}::text[])
    `;
    const closed = await tx.$queryRaw<Array<{ external_id: string }>>`
      DELETE FROM "user_content"."board_jobs"
      WHERE board_id = ${boardId}
        AND missed_reads >= ${BOARD_CLOSE_AFTER_MISSES}
      RETURNING external_id
    `;
    if (closed.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."job_postings"
        SET expires_at = now(), updated_at = ${UTC_NOW}
        WHERE source = ${site}
          AND external_id = ANY(${closed.map((row) => row.external_id)}::text[])
          AND (expires_at IS NULL OR expires_at > now())
      `;
    }
    if (listed.length > 0) {
      // job_postings timestamps other than expires_at are UTC without a
      // time zone.
      await tx.$executeRaw`
        UPDATE "user_content"."job_postings"
        SET last_seen_at = ${UTC_NOW}, expires_at = NULL,
            updated_at = ${UTC_NOW}
        WHERE source = ${site} AND external_id = ANY(${listed}::text[])
      `;
    }
    const [{ shared }] = await tx.$queryRaw<Array<{ shared: number }>>`
      SELECT count(*)::int AS shared FROM "user_content"."board_jobs"
      WHERE site = ${site} AND board_id <> ${boardId}
        AND external_id = ANY(${listed}::text[])
    `;

    const outcome: BoardReadOutcome =
      read.status === 'missing'
        ? { kind: 'missing' }
        : { kind: 'listed', openJobs: listed.length };
    const after = state ? boardAfterRead(state, outcome, now) : undefined;
    if (after) {
      const feedName = storableText(read.companyName ?? '').trim() || null;
      await tx.$executeRaw`
        UPDATE "user_content"."company_boards"
        SET status = ${after.status},
            next_refresh_at = ${after.next_refresh_at}::timestamptz,
            unfinished_reads = ${after.unfinished_reads},
            consecutive_missing = ${after.consecutive_missing},
            consecutive_failures = ${after.consecutive_failures},
            last_error = ${after.last_error === null ? null : storableText(after.last_error)},
            last_read_at = ${after.last_read_at ?? now}::timestamptz,
            last_read_had_jobs = ${after.last_read_had_jobs ?? false},
            open_jobs = ${after.open_jobs ?? listed.length},
            company_name = CASE
              WHEN ${feedName}::text IS NOT NULL
                AND COALESCE(company_name_source, 'slug') IN ('slug', 'link')
              THEN ${feedName}::text ELSE company_name END,
            company_name_source = CASE
              WHEN ${feedName}::text IS NOT NULL
                AND COALESCE(company_name_source, 'slug') IN ('slug', 'link')
              THEN 'feed' ELSE company_name_source END,
            updated_at = ${UTC_NOW}
        WHERE id = ${boardId}
      `;
    }
    return {
      status: after?.status ?? 'missing',
      listed: listed.length,
      added,
      rewritten,
      closed: closed.length,
      shared,
    };
  }

  /**
   * Writes a failed read ({@link boardAfterRead}): the status is kept,
   * the failure counted and `error` (already redacted) kept as
   * `last_error`; its jobs are left as they are.
   */
  async writeBoardFailure(
    tx: Prisma.TransactionClient,
    boardId: string,
    error: string,
    now: Date,
  ): Promise<void> {
    const state = await this.lockBoard(tx, boardId);
    if (!state) {
      return;
    }
    const after = boardAfterRead(state, { kind: 'failed', error }, now);
    await tx.$executeRaw`
      UPDATE "user_content"."company_boards"
      SET next_refresh_at = ${after.next_refresh_at}::timestamptz,
          unfinished_reads = ${after.unfinished_reads},
          consecutive_failures = ${after.consecutive_failures},
          last_error = ${after.last_error === null ? null : storableText(after.last_error)},
          updated_at = ${UTC_NOW}
      WHERE id = ${boardId}
    `;
  }

  /**
   * The next jobs of `site` whose description the backlog fetches: never
   * described and not parked by a failed call this list cycle; those
   * posted since `cutoff` or undated first, remote first, newest first;
   * then older ones in the same order.
   *
   * @param boardId - Only this board's jobs (the dry run)
   */
  async nextDescriptionBatch(
    site: BoardSite,
    cutoff: Date,
    limit: number = BOARD_DESCRIPTION_BATCH,
    boardId?: string,
  ): Promise<DescriptionTarget[]> {
    const pick = (
      ageRange: Prisma.Sql,
      count: number,
    ): Promise<DescriptionTarget[]> => this.prisma.$queryRaw<
      DescriptionTarget[]
    >`
      SELECT j.id, j.external_id AS "externalId", b.slug
      FROM "user_content"."board_jobs" j
      JOIN "user_content"."company_boards" b ON b.id = j.board_id
      WHERE j.site = ${site}
        AND j.description IS NULL
        AND j.description_failed_at IS NULL
        ${boardId ? Prisma.sql`AND j.board_id = ${boardId}` : Prisma.empty}
        AND ${ageRange}
      ORDER BY j.is_remote DESC, j.posted_at DESC NULLS LAST, j.id
      LIMIT ${count}
    `;
    const recent = await pick(
      Prisma.sql`(j.posted_at >= ${cutoff}::timestamptz OR j.posted_at IS NULL)`,
      limit,
    );
    if (recent.length >= limit) {
      return recent;
    }
    const older = await pick(
      Prisma.sql`j.posted_at < ${cutoff}::timestamptz`,
      limit - recent.length,
    );
    return [...recent, ...older];
  }

  /**
   * Writes fetched descriptions (with the job page URL when given, and
   * read for the job's current `source_updated_at`) and marks failed ones,
   * which the backlog then skips until the board's next list read clears
   * the mark.
   */
  async writeDescriptions(
    tx: Prisma.TransactionClient,
    outcomes: readonly DescriptionOutcome[],
  ): Promise<void> {
    const done = outcomes.filter(
      (
        outcome,
      ): outcome is Extract<DescriptionOutcome, { description: string }> =>
        'description' in outcome,
    );
    const failed = outcomes
      .filter((outcome) => 'failed' in outcome)
      .map((outcome) => outcome.id);
    if (done.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."board_jobs" AS j
        SET description = d.description,
            description_source_updated_at = j.source_updated_at,
            url = CASE WHEN d.url <> '' THEN d.url ELSE j.url END,
            description_failed_at = NULL,
            updated_at = ${UTC_NOW}
        FROM unnest(
          ${done.map((outcome) => outcome.id)}::text[],
          ${done.map((outcome) => storableText(outcome.description))}::text[],
          ${done.map((outcome) => storableText(outcome.url ?? ''))}::text[]
        ) AS d(id, description, url)
        WHERE j.id = d.id
      `;
    }
    if (failed.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."board_jobs"
        SET description_failed_at = now(),
            description_failures = description_failures + 1,
            updated_at = ${UTC_NOW}
        WHERE id = ANY(${failed}::text[])
      `;
    }
  }

  /**
   * Ends a site's pass: `last_run_at`, and `warm_at` once (never cleared)
   * when no `pending` board of the starter list or the crawl is left and
   * no job posted since `cutoff` (or undated) waits for its first
   * description. Ignored: boards that failed twice in a row or never
   * finished two reads, and jobs whose description failed (a posting
   * closed between its list read and its detail call).
   *
   * @returns The site's `warm_at` after the write, and whether this write
   *   set it
   */
  async finishSite(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    cutoff: Date,
  ): Promise<{ warmAt: Date | null; warmedNow: boolean }> {
    const [row] = await tx.$queryRaw<
      Array<{ warm_at: Date | null; warmed_now: boolean | null }>
    >`
      INSERT INTO "user_content"."board_index_sites"
        (site, last_run_at, warm_at, updated_at)
      VALUES (
        ${site}, now(),
        CASE WHEN NOT EXISTS (
            SELECT 1 FROM "user_content"."company_boards" b
            WHERE b.site = ${site} AND b.status = 'pending'
              AND b.origin IN ('list', 'crawl')
              AND b.consecutive_failures < 2 AND b.unfinished_reads < 2
          ) AND NOT EXISTS (
            SELECT 1 FROM "user_content"."board_jobs" j
            WHERE j.site = ${site} AND j.description IS NULL
              AND j.description_failures = 0
              AND (j.posted_at >= ${cutoff}::timestamptz OR j.posted_at IS NULL)
          )
        THEN now() END,
        ${UTC_NOW}
      )
      ON CONFLICT (site) DO UPDATE SET
        last_run_at = EXCLUDED.last_run_at,
        warm_at = COALESCE(board_index_sites.warm_at, EXCLUDED.warm_at),
        updated_at = EXCLUDED.updated_at
      RETURNING warm_at, warm_at = last_run_at AS warmed_now
    `;
    return {
      warmAt: row?.warm_at ?? null,
      warmedNow: row?.warmed_now === true,
    };
  }

  /** The board of `site` whose slug is `slug` in any case. */
  async boardBySlug(
    site: BoardSite,
    slug: string,
  ): Promise<BoardRef | undefined> {
    const [row] = await this.prisma.$queryRaw<BoardRef[]>`
      SELECT id, slug, status FROM "user_content"."company_boards"
      WHERE site = ${site} AND slug_key = ${boardSlugKey(slug)}
    `;
    return row;
  }

  /** A board's jobs in the index, and those posted since `cutoff` or undated. */
  async boardJobCounts(
    boardId: string,
    cutoff: Date,
  ): Promise<{ jobs: number; recent: number }> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ jobs: number; recent: number }>
    >`
      SELECT count(*)::int AS jobs,
             (count(*) FILTER (
               WHERE posted_at >= ${cutoff}::timestamptz OR posted_at IS NULL
             ))::int AS recent
      FROM "user_content"."board_jobs"
      WHERE board_id = ${boardId}
    `;
    return row;
  }

  /** The jobs of `site` in the index. */
  async jobCount(site: BoardSite): Promise<number> {
    const [{ jobs }] = await this.prisma.$queryRaw<Array<{ jobs: number }>>`
      SELECT count(*)::int AS jobs FROM "user_content"."board_jobs"
      WHERE site = ${site}
    `;
    return jobs;
  }

  /** The jobs of `site` without a description. */
  async undescribed(site: BoardSite, cutoff: Date): Promise<UndescribedCount> {
    const [row] = await this.prisma.$queryRaw<UndescribedCount[]>`
      SELECT count(*)::int AS waiting,
             (count(*) FILTER (
               WHERE posted_at >= ${cutoff}::timestamptz OR posted_at IS NULL
             ))::int AS recent
      FROM "user_content"."board_jobs"
      WHERE site = ${site} AND description IS NULL
    `;
    return row;
  }

  /** The boards of `site` every run skips: reads started twice that never finished. */
  async quarantinedBoards(site: BoardSite, after: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ slug: string }>>`
      SELECT slug FROM "user_content"."company_boards"
      WHERE site = ${site} AND status <> 'retired' AND unfinished_reads >= ${after}
      ORDER BY slug_key
    `;
    return rows.map((row) => row.slug);
  }

  /** `pg_total_relation_size` of `board_jobs`, in bytes. */
  async tableBytes(): Promise<number> {
    const [{ bytes }] = await this.prisma.$queryRaw<Array<{ bytes: bigint }>>`
      SELECT pg_total_relation_size('"user_content"."board_jobs"') AS bytes
    `;
    return Number(bytes);
  }

  /** Locks a board's row for the transaction and reads its schedule state. */
  private async lockBoard(
    tx: Prisma.TransactionClient,
    boardId: string,
  ): Promise<BoardStateRow | undefined> {
    const [row] = await tx.$queryRaw<BoardStateRow[]>`
      SELECT status, last_read_had_jobs, unfinished_reads,
             consecutive_missing, consecutive_failures, company_name_source
      FROM "user_content"."company_boards"
      WHERE id = ${boardId}
      FOR UPDATE
    `;
    return row;
  }

  /** One upsert of {@link writeBoardRead}; returns the rows it wrote. */
  private upsertBatch(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    boardId: string,
    rows: readonly BoardJobRow[],
  ): Promise<Array<{ inserted: boolean }>> {
    return tx.$queryRaw<Array<{ inserted: boolean }>>`
      INSERT INTO "user_content"."board_jobs" AS j
        (id, board_id, site, external_id, title, company, url, location,
         is_remote, remote_scope, location_restrictions, country, posted_at,
         source_updated_at, office_names, details, description,
         description_source_updated_at, search_words, row_hash,
         first_seen_at, updated_at)
      SELECT gen_random_uuid()::text, ${boardId}, ${site}, r.external_id,
             r.title, r.company, r.url, r.location, r.is_remote,
             r.remote_scope, r.location_restrictions, r.country, r.posted_at,
             r.source_updated_at, r.office_names, r.details, r.description,
             CASE WHEN r.description IS NOT NULL THEN r.source_updated_at END,
             r.search_words, r.row_hash, now(), ${UTC_NOW}
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
        external_id text, title text, company text, url text, location text,
        is_remote boolean, remote_scope text, location_restrictions text[],
        country text, posted_at timestamptz, source_updated_at timestamptz,
        office_names text[], details jsonb, description text,
        search_words text[], row_hash text
      )
      ON CONFLICT (site, external_id) DO UPDATE SET
        title = EXCLUDED.title,
        company = EXCLUDED.company,
        url = CASE WHEN EXCLUDED.url = '' THEN j.url ELSE EXCLUDED.url END,
        location = EXCLUDED.location,
        is_remote = EXCLUDED.is_remote,
        remote_scope = EXCLUDED.remote_scope,
        location_restrictions = EXCLUDED.location_restrictions,
        country = EXCLUDED.country,
        posted_at = EXCLUDED.posted_at,
        source_updated_at = EXCLUDED.source_updated_at,
        office_names = EXCLUDED.office_names,
        details = EXCLUDED.details,
        description = COALESCE(EXCLUDED.description, j.description),
        description_source_updated_at = CASE
          WHEN EXCLUDED.description IS NOT NULL THEN EXCLUDED.source_updated_at
          ELSE j.description_source_updated_at END,
        search_words = EXCLUDED.search_words,
        row_hash = EXCLUDED.row_hash,
        missed_reads = 0,
        description_failed_at = NULL,
        updated_at = EXCLUDED.updated_at
      WHERE j.board_id = EXCLUDED.board_id
        AND (j.row_hash IS DISTINCT FROM EXCLUDED.row_hash
          OR (EXCLUDED.description IS NOT NULL
              AND EXCLUDED.description IS DISTINCT FROM j.description)
          OR j.missed_reads > 0
          OR j.description_failed_at IS NOT NULL)
      RETURNING (xmax = 0) AS inserted
    `;
  }
}
