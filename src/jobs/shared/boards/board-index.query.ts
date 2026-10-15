import { Prisma } from '@prisma/client';
import type { BoardSite } from './board-sites';

/** What one index search asks for ({@link buildBoardSearchQuery}). */
export interface BoardSearchParams {
  site: BoardSite;
  /**
   * The query's word groups (`queryWordAlternatives`): a job matches when
   * its stored words share a word with every group. At least one group.
   */
  groups: readonly (readonly string[])[];
  /** Remote jobs only (`filters.remote`). */
  remote?: boolean;
  /**
   * ISO code, uppercase (`filters.country`): remote jobs open to it and
   * on-site or hybrid jobs in it.
   */
  country?: string;
  /** The oldest posting date shown (`maxPostingAgeDays()` ago). */
  cutoff: Date;
  /** 1-based page. */
  page: number;
  pageSize: number;
}

/** One row of {@link buildBoardSearchQuery}. */
export interface BoardSearchRow {
  /** `board_jobs.id`. */
  id: string;
  external_id: string;
  title: string;
  /** The job's own company name, when its feed gives one. */
  company: string | null;
  url: string;
  location: string;
  is_remote: boolean;
  remote_scope: string | null;
  location_restrictions: string[];
  country: string | null;
  posted_at: Date | null;
  /** Every other listing field the reader set (dates as ISO strings). */
  details: Record<string, unknown> | null;
  description: string;
  /** The board's company name. */
  board_company: string | null;
  /** The board's slug (case kept). */
  slug: string;
}

/**
 * The index search of one page: the described jobs of `site`'s active
 * boards whose stored words (`search_words`, the `matchWordSet` of the
 * title) share a word with every group of the query, with the remote and
 * country filters of `searchFeeds`, posted since `cutoff` or undated,
 * newest first and undated last, `pageSize + 1` rows from the page's
 * start (the extra row says more follow). Every value is bound.
 *
 * Two branches, each a plain range on the ordering index
 * `(site, posted_at DESC NULLS LAST, id)` ordered and limited on its own:
 * the jobs posted since the cutoff, and the undated ones. So the old jobs
 * the index keeps (most of it) are never walked, which
 * `posted_at IS NULL OR posted_at >= cutoff` in one scan could not ensure.
 * Both branches order exactly as the index does (`DESC NULLS LAST`, then
 * `id`; a plain `DESC` would sort nulls first and need a sort of every
 * matching row), so each stops after its rows. Each keeps the rows of
 * every page up to this one, and the outer query cuts this page from
 * their union.
 *
 * The country filter is `isOpenToCountry` for remote jobs (open unless
 * restricted to a list of countries without it) and the country of an
 * on-site or hybrid job, as `searchFeeds` applies them.
 */
export function buildBoardSearchQuery(params: BoardSearchParams): Prisma.Sql {
  const { site, groups, remote, country, cutoff, page, pageSize } = params;
  const conditions: Prisma.Sql[] = [
    Prisma.sql`j.site = ${site}`,
    Prisma.sql`b.status = 'active'`,
    Prisma.sql`j.description IS NOT NULL`,
    ...groups.map(
      (group) => Prisma.sql`j.search_words && ${[...group]}::text[]`,
    ),
  ];
  if (remote) {
    conditions.push(Prisma.sql`j.is_remote`);
  }
  if (country) {
    conditions.push(Prisma.sql`(
      (j.is_remote AND (j.remote_scope IS DISTINCT FROM 'restricted'
        OR cardinality(j.location_restrictions) = 0
        OR ${country}::text = ANY (j.location_restrictions)))
      OR (NOT j.is_remote AND j.country = ${country}::text)
    )`);
  }
  const match = Prisma.join(conditions, ' AND ');
  const columns = Prisma.sql`j.id, j.external_id, j.title, j.company, j.url,
    j.location, j.is_remote, j.remote_scope, j.location_restrictions,
    j.country, j.posted_at, j.details, j.description,
    b.company_name AS board_company, b.slug`;
  const branchRows = page * pageSize + 1;
  return Prisma.sql`
    SELECT * FROM (
      (SELECT ${columns}
         FROM "user_content"."board_jobs" j
         JOIN "user_content"."company_boards" b ON b.id = j.board_id
        WHERE ${match} AND j.posted_at >= ${cutoff}::timestamptz
        ORDER BY j.posted_at DESC NULLS LAST, j.id
        LIMIT ${branchRows})
      UNION ALL
      (SELECT ${columns}
         FROM "user_content"."board_jobs" j
         JOIN "user_content"."company_boards" b ON b.id = j.board_id
        WHERE ${match} AND j.posted_at IS NULL
        ORDER BY j.posted_at DESC NULLS LAST, j.id
        LIMIT ${branchRows})
    ) AS hits
    ORDER BY posted_at DESC NULLS LAST, id
    LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}
  `;
}
