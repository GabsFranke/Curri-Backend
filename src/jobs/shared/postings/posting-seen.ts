import { Prisma } from '@prisma/client';

/**
 * When a posting counts as seen: the ONE rule, in two forms that agree
 * (Prisma, in code). Nothing else spells it.
 *
 * A posting was last seen at the later of
 * - its `last_seen_at`: the last time a search returned it, or the board
 *   index job inserted, changed or reopened it;
 * - the newest `company_boards.last_read_at` among the boards with a
 *   `board_listings` row for it. Every read whose answer is written (a
 *   list, an empty list, a 404) moves it; a failed read does not, so a
 *   board that keeps failing stops vouching for its jobs.
 *
 * The daily cleanup deletes the unseen ones that nothing holds. No write
 * keeps a posting seen: its board's read does. "May be closed" does not
 * read it.
 */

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
