import { Prisma } from '@prisma/client';
import { DAY_MS, STALE_UNSEEN_DAYS } from './posting.constants';

/**
 * When a posting counts as seen: the ONE rule, in three forms that agree
 * (Prisma, SQL, in code). Nothing else spells it.
 *
 * A posting was last seen at the later of
 * - its `last_seen_at`: the last time a search returned it, or the board
 *   index job inserted, changed or reopened it;
 * - the newest `company_boards.last_read_at` among the boards with a
 *   `board_listings` row for it. Every read whose answer is written (a
 *   list, an empty list, a 404) moves it; a failed read does not, so a
 *   board that keeps failing stops vouching for its jobs.
 *
 * Unseen = last seen before {@link unseenSince}. No write keeps a posting
 * seen: its board's read does.
 */

/** A table alias of the SQL form: a plain identifier, never user text. */
const ALIAS = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The cutoff: a posting last seen before it is unseen ("May be closed"). */
export function unseenSince(now: Date): Date {
  return new Date(now.getTime() - STALE_UNSEEN_DAYS * DAY_MS);
}

/** Prisma form: the postings seen at or after `since`. */
export function seenSinceWhere(since: Date): Prisma.JobPostingWhereInput {
  return {
    OR: [
      { last_seen_at: { gte: since } },
      { board_listings: { some: { board: { last_read_at: { gte: since } } } } },
    ],
  };
}

/**
 * SQL form: true when the `job_postings` row aliased `alias` was seen at
 * or after `since`. `OFFSET 0` keeps the listing check a probe per row
 * (`board_listings_posting_id_idx`, then the board's key): left alone, the
 * planner may hash every listing instead.
 *
 * @throws Error when `alias` is not a plain identifier
 */
export function seenSinceSql(alias: string, since: Date): Prisma.Sql {
  if (!ALIAS.test(alias)) {
    throw new Error(`Not a table alias: ${alias}`);
  }
  const p = Prisma.raw(alias);
  return Prisma.sql`(${p}.last_seen_at >= (${since}::timestamptz AT TIME ZONE 'UTC') OR EXISTS (
    SELECT 1
    FROM "user_content"."board_listings" seen_l
    JOIN "user_content"."company_boards" seen_b ON seen_b.id = seen_l.board_id
    WHERE seen_l.posting_id = ${p}.id
      AND seen_b.last_read_at >= ${since}::timestamptz
    OFFSET 0
  ))`;
}

/**
 * In code, part one: the newest read of a board that lists each posting
 * of `postingIds`, in one query. A posting no board lists, or listed only
 * by boards never read, is absent.
 */
export async function boardSeenAt(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  postingIds: readonly string[],
): Promise<Map<string, Date>> {
  const ids = [...new Set(postingIds)];
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await db.$queryRaw<Array<{ posting_id: string; seen_at: Date }>>`
    SELECT l.posting_id, max(b.last_read_at) AS seen_at
    FROM "user_content"."board_listings" l
    JOIN "user_content"."company_boards" b ON b.id = l.board_id
    WHERE l.posting_id = ANY(${ids}::text[])
      AND b.last_read_at IS NOT NULL
    GROUP BY l.posting_id
  `;
  return new Map(rows.map((row) => [row.posting_id, row.seen_at]));
}

/**
 * In code, part two: when a posting was last seen, from its `last_seen_at`
 * and its {@link boardSeenAt} entry.
 */
export function postingSeenAt(
  lastSeenAt: Date,
  boardSeenAt: Date | undefined,
): Date {
  return boardSeenAt !== undefined &&
    boardSeenAt.getTime() > lastSeenAt.getTime()
    ? boardSeenAt
    : lastSeenAt;
}
