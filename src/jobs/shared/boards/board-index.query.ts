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
  /** 1-based page. */
  page: number;
  pageSize: number;
}

/**
 * The index search of one page, over `job_postings`: the open postings of
 * `site` with their full text (`description_complete`; the job writes a
 * board posting without its text as not complete) whose stored words
 * (`search_words`, the `matchWordSet` of the title) share a word with
 * every group of the query, with the remote and country filters of
 * `searchFeeds`, however long ago they were posted, newest first and
 * undated last, `pageSize + 1` rows from the page's start (the extra row
 * says more follow). Every value is bound. A posting stays searchable
 * until it closes (no board lists it any more), whatever its board's
 * status.
 *
 * One scan in the order of `job_postings_board_search_idx`
 * `(source, posted_at DESC NULLS LAST, id) WHERE description_complete`
 * (`DESC NULLS LAST`, then `id`; a plain `DESC` would sort nulls first and
 * need a sort of every matching row): for a common word the index is
 * walked from the site's newest posting and stops after the matching rows
 * of every page up to this one and the extra row. A rare word is served
 * by the GIN index `job_postings_search_words_idx` on `search_words`
 * instead, its few rows then sorted; the service plans every search for
 * its own values (`plan_cache_mode = force_custom_plan`), so the planner
 * can tell the two apart.
 *
 * The country filter is `isOpenToCountry` for remote postings (open
 * unless restricted to a list of countries without it) and the country
 * of an on-site or hybrid one, as `searchFeeds` applies them.
 */
export function buildBoardSearchQuery(params: BoardSearchParams): Prisma.Sql {
  const { site, groups, remote, country, page, pageSize } = params;
  const conditions: Prisma.Sql[] = [
    Prisma.sql`p.source = ${site}`,
    Prisma.sql`p.description_complete`,
    Prisma.sql`(p.expires_at IS NULL OR p.expires_at > now())`,
    ...groups.map(
      (group) => Prisma.sql`p.search_words && ${[...group]}::text[]`,
    ),
  ];
  if (remote) {
    conditions.push(Prisma.sql`p.is_remote`);
  }
  if (country) {
    conditions.push(Prisma.sql`(
      (p.is_remote AND (p.remote_scope IS DISTINCT FROM 'restricted'
        OR cardinality(p.location_restrictions) = 0
        OR ${country}::text = ANY (p.location_restrictions)))
      OR (NOT p.is_remote AND p.country = ${country}::text)
    )`);
  }
  return Prisma.sql`
    SELECT p.* FROM "user_content"."job_postings" p
    WHERE ${Prisma.join(conditions, ' AND ')}
    ORDER BY p.posted_at DESC NULLS LAST, p.id
    LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}
  `;
}
