import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { jobContentHash } from '../postings/content-hash.util';
import { storableCut, storableText } from '../postings/listing-normalizers';
import { extractMinYearsExperience } from '../postings/posting-classifier.util';
import { POSTING_DESCRIPTION_MAX_CHARS } from '../postings/posting.constants';
import type { UsdConverter } from '../postings/posting.mapper';
import { httpUrlOrEmpty } from '../providers/safe-url.util';
import {
  type BoardPostingWrite,
  boardPostingWrite,
} from './board-posting-write';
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
  StoredBoardPosting,
} from './readers/board-reader';

/**
 * Reads of a board in a row that do not list a job before its listing is
 * deleted: absorbs SmartRecruiters offset-paging skips and one-off short
 * answers.
 */
export const BOARD_CLOSE_AFTER_MISSES = 2;

/** Jobs per batch of a board write. */
export const BOARD_JOB_WRITE_BATCH = 500;

/** Descriptions fetched, then written in one transaction, at a time. */
export const BOARD_DESCRIPTION_BATCH = 20;

/** Postings per transaction of the orphan sweep ({@link BoardPostingsStore.closeOrphans}). */
export const BOARD_ORPHAN_SWEEP_BATCH = 500;

/** Postings per transaction of the prune ({@link BoardPostingsStore.pruneClosed}). */
export const BOARD_PRUNE_BATCH = 500;

/** What one board write did ({@link BoardPostingsStore.writeBoardRead}). */
export interface BoardWriteResult {
  /** The board's status after the read. */
  status: BoardStatus;
  /** Jobs the read listed. */
  listed: number;
  /** Postings new to the catalog. */
  added: number;
  /** Stored postings written again (changed, or written by a search since). */
  rewritten: number;
  /** Postings closed: no board lists them any more. */
  closed: number;
  /** Listed jobs another board owns (left to it). */
  shared: number;
}

/** A fetched or failed description ({@link BoardPostingsStore.writeDescriptions}). */
export type DescriptionOutcome =
  | { id: string; description: string; url?: string }
  | { id: string; failed: true };

/** A job of the description backlog ({@link BoardPostingsStore.nextDescriptionBatch}). */
export interface BacklogJob extends DescriptionTarget {
  /** Posted since the cutoff, or undated: one the warm latch waits for. */
  recent: boolean;
}

/** A site's warm latch after a write ({@link BoardPostingsStore.finishSite}). */
export interface WarmLatch {
  warmAt: Date | null;
  /** This write set `warm_at`. */
  warmedNow: boolean;
}

/** Undescribed jobs of a site ({@link BoardPostingsStore.undescribed}). */
export interface UndescribedCount {
  waiting: number;
  /** Of them, posted since the cutoff or undated. */
  recent: number;
}

/** `pg_total_relation_size` of each table of the board index, in bytes. */
export type BoardTableBytes = Readonly<
  Record<'job_postings' | 'board_listings' | 'board_posting_state', number>
>;

/** The schedule columns of a board, its slug and its name. */
interface BoardStateRow extends BoardScheduleState {
  slug: string;
  company_name: string | null;
  company_name_source: string | null;
}

/** What a batch of a board write knows of a stored posting. */
interface StoredRow {
  id: string;
  external_id: string;
  content_hash: string;
  closed: boolean;
  salary_min_usd: number | null;
  salary_max_usd: number | null;
  /** A search wrote it after the job did (`updated_at > written_at`). */
  written_since: boolean;
  has_state: boolean;
  row_hash: string | null;
  description_source_updated_at: Date | null;
  parked: boolean;
  /** This board's listing; null when it has none. */
  missed_reads: number | null;
  /** The board of its earliest listing; null when no board lists it. */
  owner: string | null;
}

/** A job of a board read and its write. */
interface JobWrite {
  job: BoardJobInput;
  write: BoardPostingWrite;
}

const UTC_NOW = Prisma.sql`now() AT TIME ZONE 'UTC'`;

/**
 * Whether `site` may turn warm: no `pending` board of the starter list or
 * the crawl is left and no listed posting posted since `cutoff` (or
 * undated) waits for its first text. Ignored: boards that failed twice in
 * a row or never finished two reads, and postings whose text failed (a
 * posting closed between its list read and its detail call).
 */
function warmReady(site: BoardSite, cutoff: Date): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
      SELECT 1 FROM "user_content"."company_boards" b
      WHERE b.site = ${site} AND b.status = 'pending'
        AND b.origin IN ('list', 'crawl')
        AND b.consecutive_failures < 2 AND b.unfinished_reads < 2
    ) AND NOT EXISTS (
      SELECT 1 FROM "user_content"."job_postings" p
      JOIN "user_content"."board_posting_state" s
        ON s.posting_id = p.id
      WHERE p.source = ${site} AND NOT p.description_complete
        AND s.description_failures = 0
        AND (p.posted_at >= ${cutoff}::timestamptz AT TIME ZONE 'UTC'
          OR p.posted_at IS NULL)
        AND EXISTS (
          SELECT 1 FROM "user_content"."board_listings" l
          WHERE l.posting_id = p.id
        )
    )`;
}

/** `(a, b)` in the order of the search upsert's keys (code units, not SQL collation). */
function byKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The board's name after a read: a company name from the feed replaces
 * one made from a link or the slug; any other name stays.
 */
function boardNameAfterRead(
  board: BoardStateRow,
  feedName: string | undefined,
): { name: string | null; source: string | null } {
  const feed = storableText(feedName ?? '').trim() || null;
  return feed && ['slug', 'link'].includes(board.company_name_source ?? 'slug')
    ? { name: feed, source: 'feed' }
    : { name: board.company_name, source: board.company_name_source };
}

/**
 * The board index's storage and the board writes of the refresher. Board
 * jobs are postings (`job_postings`, one row per `(source, external_id)`,
 * as a search stores them); `board_listings` says which boards list each
 * one, and `board_posting_state` holds the job's notes on it. Every write
 * takes the caller's transaction, which starts with the lease guard
 * ({@link BoardWriteQueue}); reads use the pool.
 *
 * A board read is written in one transaction ({@link writeBoardRead}): the
 * board is locked and its name worked out, each listed job's write is
 * built in code ({@link boardPostingWrite}), and its jobs are written in
 * batches of {@link BOARD_JOB_WRITE_BATCH}, sorted by key as the search
 * upsert sorts them. Each batch locks the stored postings it rewrites or
 * reopens in key order before any write, so a search upserting them waits
 * for the batch. A deadlock is still possible (a search inserting a new
 * posting the batch also inserts, or holding a posting the closing locks
 * after the batches); Postgres then rolls one side back, and a board
 * write rolled back counts as the board's failed read. A posting is
 * written only when it is new, or when this board owns it (its earliest
 * listing, or no listing at all) and its row hash or text changed, it has
 * no state yet, or a search wrote it since the job did; an unchanged job
 * costs no statement. Every listing of the board the read did not list misses a
 * read; at {@link BOARD_CLOSE_AFTER_MISSES} it is deleted, and a posting
 * no board lists any more is closed (`expires_at` now: "May be closed").
 * A listed posting that was closed opens again, with the same id. A 404 or
 * an empty read lists nothing.
 *
 * `last_seen_at` is set only when a posting is inserted, rewritten or
 * opened again, and `updated_at` only by a content write, which also sets
 * the state's `written_at` to the same value. Raw inserts supply what
 * Prisma would (`id`, `updated_at`) and the other timestamps; columns
 * without a time zone are written as `now() AT TIME ZONE 'UTC'`, whatever
 * the session's time zone.
 */
@Injectable()
export class BoardPostingsStore {
  constructor(private readonly prisma: PrismaService) {}

  /** What the index keeps of each job a board lists, by external id. */
  async storedJobs(boardId: string): Promise<Map<string, StoredBoardPosting>> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        external_id: string;
        described: boolean;
        source_updated_at: Date | null;
        description_source_updated_at: Date | null;
        office_names: string[] | null;
      }>
    >`
      SELECT p.id, p.external_id, p.description_complete AS described,
             s.source_updated_at, s.description_source_updated_at,
             s.office_names
      FROM "user_content"."board_listings" l
      JOIN "user_content"."job_postings" p ON p.id = l.posting_id
      LEFT JOIN "user_content"."board_posting_state" s
        ON s.posting_id = p.id
      WHERE l.board_id = ${boardId}
    `;
    return new Map(
      rows.map((row) => [
        row.external_id,
        {
          postingId: row.id,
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
    tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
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
   * {@link releaseClaim} on the pool, outside the lease guard: for a pass
   * whose guarded writes can no longer run (the lease was lost, or a write
   * failed for a reason that is not the board's). A new lease holder that
   * claimed the board meanwhile may see it due again the same day.
   */
  releaseClaimOutsideLease(boardId: string): Promise<void> {
    return this.releaseClaim(this.prisma, boardId);
  }

  /**
   * Writes one read of a board, as described on the class, with salaries
   * converted by `toUsd`, and the board's state after it
   * ({@link boardAfterRead}) with its name ({@link boardNameAfterRead}).
   * A board deleted since its claim writes nothing.
   */
  async writeBoardRead(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    boardId: string,
    read: BoardRead,
    now: Date,
    toUsd: UsdConverter,
  ): Promise<BoardWriteResult> {
    const state = await this.lockBoard(tx, boardId);
    const listed = [...new Set(read.listedIds.map(storableText))];
    const result: BoardWriteResult = {
      status: 'missing',
      listed: listed.length,
      added: 0,
      rewritten: 0,
      closed: 0,
      shared: 0,
    };
    if (!state) {
      return result;
    }
    const name = boardNameAfterRead(state, read.companyName);
    const board = { site, slug: state.slug, companyName: name.name };
    // One write per id as stored, the first the read gives.
    const writes = new Map<string, JobWrite>();
    for (const job of read.jobs) {
      const write = boardPostingWrite(job, board, toUsd, now);
      if (write && !writes.has(write.posting.external_id)) {
        writes.set(write.posting.external_id, { job, write });
      }
    }
    const ordered = [...writes.values()].sort((a, b) =>
      byKey(a.write.posting.external_id, b.write.posting.external_id),
    );
    for (
      let start = 0;
      start < ordered.length;
      start += BOARD_JOB_WRITE_BATCH
    ) {
      await this.writeBatch(
        tx,
        site,
        boardId,
        board,
        ordered.slice(start, start + BOARD_JOB_WRITE_BATCH),
        toUsd,
        now,
        result,
      );
    }
    result.closed = await this.missAndClose(tx, boardId, listed);

    const outcome: BoardReadOutcome =
      read.status === 'missing'
        ? { kind: 'missing' }
        : { kind: 'listed', openJobs: listed.length };
    const after = boardAfterRead(state, outcome, now);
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
          company_name = ${name.name},
          company_name_source = ${name.source},
          updated_at = ${UTC_NOW}
      WHERE id = ${boardId}
    `;
    result.status = after.status;
    return result;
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
   * The next listed postings of `site` whose text the backlog fetches:
   * without their full text and not parked by a failed call this list
   * cycle; those posted since `cutoff` or undated first (`recent`), remote
   * first, newest first; then older ones in the same order. Each comes
   * with the slug of the board that owns it.
   *
   * @param boardId - Only the jobs this board lists (the dry run)
   */
  async nextDescriptionBatch(
    site: BoardSite,
    cutoff: Date,
    limit: number = BOARD_DESCRIPTION_BATCH,
    boardId?: string,
  ): Promise<BacklogJob[]> {
    const since = Prisma.sql`${cutoff}::timestamptz AT TIME ZONE 'UTC'`;
    const pick = (
      ageRange: Prisma.Sql,
      count: number,
    ): Promise<DescriptionTarget[]> => this.prisma.$queryRaw<
      DescriptionTarget[]
    >`
      SELECT p.id, p.external_id AS "externalId", o.slug
      FROM "user_content"."job_postings" p
      JOIN "user_content"."board_posting_state" s ON s.posting_id = p.id
      CROSS JOIN LATERAL (
        SELECT b.slug
        FROM "user_content"."board_listings" l
        JOIN "user_content"."company_boards" b ON b.id = l.board_id
        WHERE l.posting_id = p.id
        ORDER BY l.first_listed_at, l.board_id
        LIMIT 1
      ) o
      WHERE p.source = ${site}
        AND NOT p.description_complete
        AND s.description_failed_at IS NULL
        ${
          boardId
            ? Prisma.sql`AND EXISTS (
                SELECT 1 FROM "user_content"."board_listings" bl
                WHERE bl.posting_id = p.id AND bl.board_id = ${boardId})`
            : Prisma.empty
        }
        AND ${ageRange}
      ORDER BY p.is_remote DESC, p.posted_at DESC NULLS LAST, p.id
      LIMIT ${count}
    `;
    const recent = (
      await pick(
        Prisma.sql`(p.posted_at >= ${since} OR p.posted_at IS NULL)`,
        limit,
      )
    ).map((job) => ({ ...job, recent: true }));
    if (recent.length >= limit) {
      return recent;
    }
    const older = await pick(
      Prisma.sql`p.posted_at < ${since}`,
      limit - recent.length,
    );
    return [...recent, ...older.map((job) => ({ ...job, recent: false }))];
  }

  /**
   * Writes fetched texts (with the job page URL when given): the text,
   * `description_complete`, and the content hash and years it gives, in
   * one statement; the state records the `source_updated_at` it was read
   * for. Failed calls are parked: the backlog skips them until the board's
   * next list read.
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
      const postings = await tx.$queryRaw<
        Array<{
          id: string;
          external_id: string;
          title: string;
          company: string;
        }>
      >`
        SELECT id, external_id, title, company
        FROM "user_content"."job_postings"
        WHERE id = ANY(${done.map((outcome) => outcome.id)}::text[])
      `;
      const byId = new Map(postings.map((posting) => [posting.id, posting]));
      const texts = done
        .flatMap((outcome) => {
          const posting = byId.get(outcome.id);
          if (!posting) {
            return [];
          }
          const description = storableCut(
            outcome.description,
            POSTING_DESCRIPTION_MAX_CHARS,
          );
          return [
            {
              key: posting.external_id,
              id: posting.id,
              description,
              content_hash: jobContentHash({ ...posting, description }),
              years: extractMinYearsExperience(
                `${posting.title}\n${description}`,
              ),
              url: httpUrlOrEmpty(storableText(outcome.url ?? '')),
            },
          ];
        })
        .sort((a, b) => byKey(a.key, b.key));
      const ids = texts.map((text) => text.id);
      await this.lockPostings(tx, ids);
      await tx.$executeRaw`
        UPDATE "user_content"."job_postings" AS p
        SET description = d.description,
            description_complete = true,
            content_hash = d.content_hash,
            min_years_experience = d.years,
            url = CASE WHEN d.url <> '' THEN d.url ELSE p.url END,
            updated_at = ${UTC_NOW}
        FROM jsonb_to_recordset(${JSON.stringify(texts)}::jsonb) AS d(
          id text, description text, content_hash text, years int, url text
        )
        WHERE p.id = d.id
      `;
      await tx.$executeRaw`
        UPDATE "user_content"."board_posting_state"
        SET description_source_updated_at = source_updated_at,
            description_failed_at = NULL,
            written_at = ${UTC_NOW}
        WHERE posting_id = ANY(${ids}::text[])
      `;
    }
    if (failed.length > 0) {
      await this.park(tx, failed);
    }
  }

  /**
   * Ends a site's pass: `last_run_at`, and `warm_at` once (never cleared)
   * when the site may turn warm ({@link warmReady}).
   *
   * @returns The site's `warm_at` after the write, and whether this write
   *   set it
   */
  async finishSite(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    cutoff: Date,
  ): Promise<WarmLatch> {
    const [row] = await tx.$queryRaw<
      Array<{ warm_at: Date | null; warmed_now: boolean | null }>
    >`
      INSERT INTO "user_content"."board_index_sites"
        (site, last_run_at, warm_at, updated_at)
      VALUES (
        ${site}, now(),
        CASE WHEN ${warmReady(site, cutoff)} THEN now() END,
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

  /**
   * Sets `warm_at` once (never cleared) when the site may turn warm
   * ({@link warmReady}), in the middle of a pass: `last_run_at` is left to
   * {@link finishSite}. The pass calls it once the recent part of its
   * description backlog is done, so the site answers from the index while
   * the older texts are fetched.
   *
   * @returns The site's `warm_at` after the write, and whether this write
   *   set it
   */
  async markWarm(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    cutoff: Date,
  ): Promise<WarmLatch> {
    // `warm_at` keeps milliseconds: now() is rounded the same way to tell
    // this write's value.
    const [row] = await tx.$queryRaw<
      Array<{ warm_at: Date | null; warmed_now: boolean | null }>
    >`
      INSERT INTO "user_content"."board_index_sites"
        (site, warm_at, updated_at)
      VALUES (
        ${site},
        CASE WHEN ${warmReady(site, cutoff)} THEN now() END,
        ${UTC_NOW}
      )
      ON CONFLICT (site) DO UPDATE SET
        warm_at = COALESCE(board_index_sites.warm_at, EXCLUDED.warm_at),
        updated_at = EXCLUDED.updated_at
      RETURNING warm_at, warm_at = now()::timestamptz(3) AS warmed_now
    `;
    return {
      warmAt: row?.warm_at ?? null,
      warmedNow: row?.warmed_now === true,
    };
  }

  /**
   * One batch of the orphan sweep of a warm site: closes (`expires_at`
   * now) up to {@link BOARD_ORPHAN_SWEEP_BATCH} open postings of `site`
   * after `afterId` (in id order) that no board lists, such as those a
   * search stored from the site's live path. The search shows only
   * postings a board lists.
   *
   * @returns How many it closed, and the last id it looked at (null when
   *   none was left)
   */
  async closeOrphans(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    afterId: string,
  ): Promise<{ closed: number; lastId: string | null }> {
    const [row] = await tx.$queryRaw<
      Array<{ last_id: string | null; closed: number }>
    >`
      WITH batch AS (
        SELECT p.id FROM "user_content"."job_postings" p
        WHERE p.source = ${site} AND p.expires_at IS NULL
          AND p.id > ${afterId}
          AND NOT EXISTS (
            SELECT 1 FROM "user_content"."board_listings" l
            WHERE l.posting_id = p.id
          )
        ORDER BY p.id
        LIMIT ${BOARD_ORPHAN_SWEEP_BATCH}
      ), closed AS (
        UPDATE "user_content"."job_postings" AS p
        SET expires_at = now()
        FROM batch WHERE p.id = batch.id
        RETURNING p.id
      )
      SELECT (SELECT max(id) FROM batch) AS last_id,
             (SELECT count(*) FROM closed)::int AS closed
    `;
    return { closed: row?.closed ?? 0, lastId: row?.last_id ?? null };
  }

  /**
   * One batch of the prune of `site`: deletes, of up to
   * {@link BOARD_PRUNE_BATCH} postings after `afterId` (in id order) that
   * closed more than a day ago and no board lists, those no user holds,
   * with their listings and state. Not at once on closing: a search that
   * read one a moment ago may still be writing a user's row, and a job
   * listed again the next day keeps its id.
   *
   * The batch is locked first (`FOR UPDATE`, in the search upsert's key
   * order), then a second statement deletes the postings without a
   * `user_job_states` row. It sees a row committed while the lock waited
   * (a run writer holds its postings `FOR KEY SHARE`), and a run writer
   * that comes later waits on the lock and finds the posting gone, so the
   * cascade never removes a user's row.
   *
   * @returns How many it deleted, and the last id it looked at (null when
   *   none was left)
   */
  async pruneClosed(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    afterId: string,
  ): Promise<{ deleted: number; lastId: string | null }> {
    const batch = await tx.$queryRaw<
      Array<{ id: string; external_id: string }>
    >`
      SELECT p.id, p.external_id FROM "user_content"."job_postings" p
      WHERE p.source = ${site}
        AND p.expires_at < now() - interval '1 day'
        AND p.id > ${afterId}
        AND NOT EXISTS (
          SELECT 1 FROM "user_content"."board_listings" l
          WHERE l.posting_id = p.id
        )
      ORDER BY p.id
      LIMIT ${BOARD_PRUNE_BATCH}
    `;
    if (batch.length === 0) {
      return { deleted: 0, lastId: null };
    }
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT p.id FROM "user_content"."job_postings" p
      JOIN unnest(${[...batch]
        .sort((a, b) => byKey(a.external_id, b.external_id))
        .map((row) => row.id)}::text[]) WITH ORDINALITY AS u(id, n)
        ON p.id = u.id
      WHERE p.expires_at < now() - interval '1 day'
      ORDER BY u.n
      FOR UPDATE OF p
    `;
    const deleted =
      locked.length === 0
        ? 0
        : await tx.$executeRaw`
            DELETE FROM "user_content"."job_postings" p
            WHERE p.id = ANY(${locked.map((row) => row.id)}::text[])
              AND NOT EXISTS (
                SELECT 1 FROM "user_content"."user_job_states" s
                WHERE s.posting_id = p.id
              )
              AND NOT EXISTS (
                SELECT 1 FROM "user_content"."board_listings" l
                WHERE l.posting_id = p.id
              )
          `;
    // The batch's last id in its SQL order, the order `p.id >` pages by.
    return { deleted, lastId: batch[batch.length - 1].id };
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

  /** The jobs a board lists, and those posted since `cutoff` or undated. */
  async boardJobCounts(
    boardId: string,
    cutoff: Date,
  ): Promise<{ jobs: number; recent: number }> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ jobs: number; recent: number }>
    >`
      SELECT count(*)::int AS jobs,
             (count(*) FILTER (
               WHERE p.posted_at >= ${cutoff}::timestamptz AT TIME ZONE 'UTC'
                 OR p.posted_at IS NULL
             ))::int AS recent
      FROM "user_content"."board_listings" l
      JOIN "user_content"."job_postings" p ON p.id = l.posting_id
      WHERE l.board_id = ${boardId}
    `;
    return row;
  }

  /** The postings of `site` some board lists. */
  async jobCount(site: BoardSite): Promise<number> {
    const [{ jobs }] = await this.prisma.$queryRaw<Array<{ jobs: number }>>`
      SELECT count(*)::int AS jobs FROM "user_content"."job_postings" p
      WHERE p.source = ${site}
        AND EXISTS (
          SELECT 1 FROM "user_content"."board_listings" l
          WHERE l.posting_id = p.id
        )
    `;
    return jobs;
  }

  /** The listed postings of `site` without their full text. */
  async undescribed(site: BoardSite, cutoff: Date): Promise<UndescribedCount> {
    const [row] = await this.prisma.$queryRaw<UndescribedCount[]>`
      SELECT count(*)::int AS waiting,
             (count(*) FILTER (
               WHERE p.posted_at >= ${cutoff}::timestamptz AT TIME ZONE 'UTC'
                 OR p.posted_at IS NULL
             ))::int AS recent
      FROM "user_content"."job_postings" p
      WHERE p.source = ${site} AND NOT p.description_complete
        AND EXISTS (
          SELECT 1 FROM "user_content"."board_listings" l
          WHERE l.posting_id = p.id
        )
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

  /** `pg_total_relation_size` of the three tables the index writes. */
  async tableBytes(): Promise<BoardTableBytes> {
    const [row] = await this.prisma.$queryRaw<
      Array<Record<keyof BoardTableBytes, bigint>>
    >`
      SELECT pg_total_relation_size('"user_content"."job_postings"') AS job_postings,
             pg_total_relation_size('"user_content"."board_listings"') AS board_listings,
             pg_total_relation_size('"user_content"."board_posting_state"') AS board_posting_state
    `;
    return {
      job_postings: Number(row.job_postings),
      board_listings: Number(row.board_listings),
      board_posting_state: Number(row.board_posting_state),
    };
  }

  /** Locks a board's row for the transaction and reads its state and name. */
  private async lockBoard(
    tx: Prisma.TransactionClient,
    boardId: string,
  ): Promise<BoardStateRow | undefined> {
    const [row] = await tx.$queryRaw<BoardStateRow[]>`
      SELECT status, last_read_had_jobs, unfinished_reads,
             consecutive_missing, consecutive_failures, slug, company_name,
             company_name_source
      FROM "user_content"."company_boards"
      WHERE id = ${boardId}
      FOR UPDATE
    `;
    return row;
  }

  /**
   * One batch of {@link writeBoardRead}, in key order: reads what is
   * stored of its jobs, sorts each into new, changed, listing only and
   * unchanged, and writes only what must change, adding to `result`.
   */
  private async writeBatch(
    tx: Prisma.TransactionClient,
    site: BoardSite,
    boardId: string,
    board: { site: BoardSite; slug: string; companyName: string | null },
    batch: readonly JobWrite[],
    toUsd: UsdConverter,
    now: Date,
    result: BoardWriteResult,
  ): Promise<void> {
    const stored = new Map(
      (
        await tx.$queryRaw<StoredRow[]>`
          SELECT p.id, p.external_id, p.content_hash,
                 p.expires_at IS NOT NULL AS closed,
                 p.salary_min_usd, p.salary_max_usd,
                 COALESCE(p.updated_at > s.written_at, false) AS written_since,
                 s.posting_id IS NOT NULL AS has_state, s.row_hash,
                 s.description_source_updated_at,
                 s.description_failed_at IS NOT NULL AS parked,
                 l.missed_reads,
                 (SELECT o.board_id FROM "user_content"."board_listings" o
                  WHERE o.posting_id = p.id
                  ORDER BY o.first_listed_at, o.board_id
                  LIMIT 1) AS owner
          FROM "user_content"."job_postings" p
          LEFT JOIN "user_content"."board_posting_state" s
            ON s.posting_id = p.id
          LEFT JOIN "user_content"."board_listings" l
            ON l.posting_id = p.id AND l.board_id = ${boardId}
          WHERE p.source = ${site}
            AND p.external_id = ANY(${batch.map((each) => each.write.posting.external_id)}::text[])
        `
      ).map((row) => [row.external_id, row]),
    );

    // Each job's write, its stored row, and whether its text is the read's.
    const upserts: Array<JobWrite & { row?: StoredRow; fromRead: boolean }> =
      [];
    const textNeeded: string[] = [];
    const reset: string[] = [];
    const reopen: string[] = [];
    const unpark: string[] = [];
    const parkKeys = new Set<string>();
    for (const each of batch) {
      const { job, write } = each;
      const row = stored.get(write.posting.external_id);
      if (job.descriptionFailed) {
        parkKeys.add(write.posting.external_id);
      }
      if (!row) {
        upserts.push({ ...each, fromRead: write.described });
        continue;
      }
      if ((row.missed_reads ?? 0) > 0) {
        reset.push(row.id);
      }
      if (row.owner !== null && row.owner !== boardId) {
        result.shared += 1;
        parkKeys.delete(write.posting.external_id);
        if (row.closed) {
          reopen.push(row.id);
        }
        continue;
      }
      const changed =
        !row.has_state ||
        row.row_hash !== write.rowHash ||
        (write.described && write.posting.content_hash !== row.content_hash) ||
        row.written_since;
      if (changed) {
        upserts.push({ ...each, row, fromRead: write.described });
        if (!write.described) {
          textNeeded.push(row.id);
        }
        continue;
      }
      if (row.closed) {
        reopen.push(row.id);
      }
      if (row.parked) {
        unpark.push(row.id);
      }
    }

    // Every stored posting the batch writes (rewritten or reopened), locked
    // in key order before any write, as the search upsert locks them: a
    // search upserting the same postings waits instead of deadlocking.
    const writtenIds = new Set([
      ...upserts.flatMap(({ row }) => (row ? [row.id] : [])),
      ...reopen,
    ]);
    const locked = await this.lockPostings(
      tx,
      [...stored.values()]
        .filter((row) => writtenIds.has(row.id))
        .sort((a, b) => byKey(a.external_id, b.external_id))
        .map((row) => row.id),
    );
    // A posting deleted since the read above (none is expected: the prune
    // runs in this queue, and the nightly cleanup leaves closed board
    // postings alone) is not reopened, listed or parked, so no write refers
    // to a missing row: a changed job is written as new, and the next read
    // lists an unchanged one again, as new.
    const vanished = new Set([...writtenIds].filter((id) => !locked.has(id)));
    if (vanished.size > 0) {
      for (const [key, row] of stored) {
        if (vanished.has(row.id)) {
          stored.delete(key);
        }
      }
      for (const upsert of upserts) {
        if (upsert.row && vanished.has(upsert.row.id)) {
          upsert.row = undefined;
        }
      }
      const kept = reopen.filter((id) => !vanished.has(id));
      reopen.splice(0, reopen.length, ...kept);
    }

    // A changed job the read gave no text for keeps its stored text, so
    // its content hash and years come from the whole text.
    if (textNeeded.length > 0) {
      const texts = new Map(
        (
          await tx.$queryRaw<Array<{ id: string; description: string }>>`
            SELECT id, description FROM "user_content"."job_postings"
            WHERE id = ANY(${textNeeded}::text[])
          `
        ).map((row) => [row.id, row.description]),
      );
      for (const upsert of upserts) {
        const text = upsert.row ? texts.get(upsert.row.id) : undefined;
        if (text) {
          upsert.write = boardPostingWrite(
            { ...upsert.job, description: text },
            board,
            toUsd,
            now,
          )!;
        }
      }
    }

    const ids = new Map<string, string>();
    for (const row of stored.values()) {
      ids.set(row.external_id, row.id);
    }
    if (upserts.length > 0) {
      const written = await this.upsertPostings(tx, upserts);
      for (const row of written) {
        ids.set(row.external_id, row.id);
        if (row.inserted) {
          result.added += 1;
        } else {
          result.rewritten += 1;
        }
      }
      await tx.$executeRaw`
        INSERT INTO "user_content"."board_posting_state" AS s
          (posting_id, row_hash, written_at, source_updated_at, office_names,
           description_source_updated_at)
        SELECT r.posting_id, r.row_hash, ${UTC_NOW}, r.source_updated_at,
               r.office_names, r.description_source_updated_at
        FROM jsonb_to_recordset(${JSON.stringify(
          upserts.map(({ write, row, fromRead }) => ({
            posting_id: ids.get(write.posting.external_id),
            row_hash: write.rowHash,
            source_updated_at: write.sourceUpdatedAt,
            office_names: write.officeNames,
            description_source_updated_at: fromRead
              ? write.sourceUpdatedAt
              : (row?.description_source_updated_at ?? null),
          })),
        )}::jsonb) AS r(
          posting_id text, row_hash text, source_updated_at timestamptz,
          office_names text[], description_source_updated_at timestamptz
        )
        ON CONFLICT (posting_id) DO UPDATE SET
          row_hash = EXCLUDED.row_hash,
          written_at = EXCLUDED.written_at,
          source_updated_at = EXCLUDED.source_updated_at,
          office_names = EXCLUDED.office_names,
          description_source_updated_at = EXCLUDED.description_source_updated_at,
          description_failed_at = NULL
      `;
    }

    const unlisted = batch
      .map(({ write }) => write.posting.external_id)
      .filter((key) => {
        const row = stored.get(key);
        return !row || row.missed_reads === null;
      })
      .map((key) => ids.get(key))
      .filter((id): id is string => id !== undefined);
    if (unlisted.length > 0) {
      await tx.$executeRaw`
        INSERT INTO "user_content"."board_listings" (board_id, posting_id)
        SELECT ${boardId}, posting_id
        FROM unnest(${unlisted}::text[]) AS posting_id
        ON CONFLICT DO NOTHING
      `;
    }
    if (reset.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."board_listings" SET missed_reads = 0
        WHERE board_id = ${boardId} AND posting_id = ANY(${reset}::text[])
      `;
    }
    if (reopen.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."job_postings"
        SET expires_at = NULL, last_seen_at = ${UTC_NOW}
        WHERE id = ANY(${reopen}::text[])
      `;
    }
    if (unpark.length > 0) {
      await tx.$executeRaw`
        UPDATE "user_content"."board_posting_state"
        SET description_failed_at = NULL
        WHERE posting_id = ANY(${unpark}::text[])
      `;
    }
    const park = [...parkKeys]
      .map((key) => ids.get(key))
      .filter((id): id is string => id !== undefined);
    if (park.length > 0) {
      await this.park(tx, park);
    }
  }

  /**
   * Inserts or rewrites the postings of `upserts`, in their order. A
   * rewrite keeps `id`, `first_seen_at` and `created_at`, the URL when the
   * read gives none, and the USD values a read cannot convert (no rate);
   * it sets `last_seen_at` and `updated_at` to now.
   */
  private upsertPostings(
    tx: Prisma.TransactionClient,
    upserts: ReadonlyArray<{ write: BoardPostingWrite; row?: StoredRow }>,
  ): Promise<Array<{ id: string; external_id: string; inserted: boolean }>> {
    const rows = upserts.map(({ write, row }) => ({
      ...write.posting,
      salary_min_usd:
        write.posting.salary_min_usd === undefined
          ? (row?.salary_min_usd ?? null)
          : write.posting.salary_min_usd,
      salary_max_usd:
        write.posting.salary_max_usd === undefined
          ? (row?.salary_max_usd ?? null)
          : write.posting.salary_max_usd,
    }));
    return tx.$queryRaw<
      Array<{ id: string; external_id: string; inserted: boolean }>
    >`
      INSERT INTO "user_content"."job_postings" AS p
        (id, source, external_id, title, company, description,
         description_complete, url, location, is_remote, employment_type,
         salary_min, salary_max, salary_currency, salary_min_usd,
         salary_max_usd, salary_period, posted_at, seniority,
         min_years_experience, country, location_restrictions,
         timezone_restrictions, remote_scope, expires_at, content_hash,
         search_words, first_seen_at, last_seen_at, created_at, updated_at)
      SELECT gen_random_uuid()::text, r.source, r.external_id, r.title,
             r.company, r.description, r.description_complete, r.url,
             r.location, r.is_remote, r.employment_type, r.salary_min,
             r.salary_max, r.salary_currency, r.salary_min_usd,
             r.salary_max_usd, r.salary_period,
             r.posted_at AT TIME ZONE 'UTC', r.seniority,
             r.min_years_experience, r.country, r.location_restrictions,
             r.timezone_restrictions, r.remote_scope, r.expires_at,
             r.content_hash, r.search_words, ${UTC_NOW}, ${UTC_NOW},
             ${UTC_NOW}, ${UTC_NOW}
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
        source text, external_id text, title text, company text,
        description text, description_complete boolean, url text,
        location text, is_remote boolean, employment_type text,
        salary_min int, salary_max int, salary_currency text,
        salary_min_usd int, salary_max_usd int, salary_period text,
        posted_at timestamptz, seniority text, min_years_experience int,
        country text, location_restrictions text[],
        timezone_restrictions float8[], remote_scope text,
        expires_at timestamptz, content_hash text, search_words text[]
      )
      ON CONFLICT (source, external_id) DO UPDATE SET
        title = EXCLUDED.title,
        company = EXCLUDED.company,
        description = EXCLUDED.description,
        description_complete = EXCLUDED.description_complete,
        url = CASE WHEN EXCLUDED.url = '' THEN p.url ELSE EXCLUDED.url END,
        location = EXCLUDED.location,
        is_remote = EXCLUDED.is_remote,
        employment_type = EXCLUDED.employment_type,
        salary_min = EXCLUDED.salary_min,
        salary_max = EXCLUDED.salary_max,
        salary_currency = EXCLUDED.salary_currency,
        salary_min_usd = EXCLUDED.salary_min_usd,
        salary_max_usd = EXCLUDED.salary_max_usd,
        salary_period = EXCLUDED.salary_period,
        posted_at = EXCLUDED.posted_at,
        seniority = EXCLUDED.seniority,
        min_years_experience = EXCLUDED.min_years_experience,
        country = EXCLUDED.country,
        location_restrictions = EXCLUDED.location_restrictions,
        timezone_restrictions = EXCLUDED.timezone_restrictions,
        remote_scope = EXCLUDED.remote_scope,
        expires_at = EXCLUDED.expires_at,
        content_hash = EXCLUDED.content_hash,
        search_words = EXCLUDED.search_words,
        last_seen_at = EXCLUDED.last_seen_at,
        updated_at = EXCLUDED.updated_at
      RETURNING p.id, p.external_id, (xmax = 0) AS inserted
    `;
  }

  /**
   * Counts a missed read for every listing of the board the read did not
   * list, deletes those that reach {@link BOARD_CLOSE_AFTER_MISSES}, and
   * closes the postings no board lists any more.
   *
   * @returns How many postings it closed
   */
  private async missAndClose(
    tx: Prisma.TransactionClient,
    boardId: string,
    listed: readonly string[],
  ): Promise<number> {
    await tx.$executeRaw`
      UPDATE "user_content"."board_listings" AS l
      SET missed_reads = l.missed_reads + 1
      FROM "user_content"."job_postings" p
      WHERE l.board_id = ${boardId} AND p.id = l.posting_id
        AND p.external_id <> ALL(${listed}::text[])
    `;
    const gone = await tx.$queryRaw<Array<{ posting_id: string }>>`
      DELETE FROM "user_content"."board_listings"
      WHERE board_id = ${boardId}
        AND missed_reads >= ${BOARD_CLOSE_AFTER_MISSES}
      RETURNING posting_id
    `;
    if (gone.length === 0) {
      return 0;
    }
    const closing = (
      await tx.$queryRaw<Array<{ id: string; external_id: string }>>`
        SELECT p.id, p.external_id FROM "user_content"."job_postings" p
        WHERE p.id = ANY(${gone.map((row) => row.posting_id)}::text[])
          AND (p.expires_at IS NULL OR p.expires_at > now())
          AND NOT EXISTS (
            SELECT 1 FROM "user_content"."board_listings" l
            WHERE l.posting_id = p.id
          )
      `
    )
      .sort((a, b) => byKey(a.external_id, b.external_id))
      .map((row) => row.id);
    if (closing.length === 0) {
      return 0;
    }
    await this.lockPostings(tx, closing);
    return tx.$executeRaw`
      UPDATE "user_content"."job_postings" SET expires_at = now()
      WHERE id = ANY(${closing}::text[])
    `;
  }

  /** Parks the texts of `postingIds`: a failed call, counted. */
  private async park(
    tx: Prisma.TransactionClient,
    postingIds: readonly string[],
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE "user_content"."board_posting_state"
      SET description_failed_at = now(),
          description_failures = description_failures + 1
      WHERE posting_id = ANY(${postingIds}::text[])
    `;
  }

  /**
   * Locks the postings of `ids` in that order (the search upsert's key
   * order, for every caller), as an update of them would. One call is
   * ordered; two calls in one transaction are not ordered together, so a
   * batch takes every lock it needs in one call before its writes.
   *
   * @returns The ids it locked: a posting deleted meanwhile is left out
   */
  private async lockPostings(
    tx: Prisma.TransactionClient,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) {
      return new Set();
    }
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT p.id FROM "user_content"."job_postings" p
      JOIN unnest(${ids}::text[]) WITH ORDINALITY AS u(id, n) ON p.id = u.id
      ORDER BY u.n
      FOR NO KEY UPDATE OF p
    `;
    return new Set(rows.map((row) => row.id));
  }
}
