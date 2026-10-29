/**
 * Plausible annual salaries in USD: a salary with a bound below or above
 * is a misread (a monthly amount read as yearly, a typo) and is dropped,
 * at upsert and by the exchange-rate recompute.
 */
export const SALARY_MIN_PLAUSIBLE_USD = 1_000;
export const SALARY_MAX_PLAUSIBLE_USD = 2_000_000;

/** One day in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Longest stored posting description, the same cap providers apply. */
export const POSTING_DESCRIPTION_MAX_CHARS = 12_000;

/**
 * Source of a posting a user pasted (`POST dashboard/jobs/postings/manual`).
 * Private to that user: its `external_id` hashes their id, no provider has
 * this source, and the public board, the Jobs For You lists, the public
 * detail and board discovery never read it.
 */
export const MANUAL_POSTING_SOURCE = 'manual';

/** Query-log freshness when `JOBS_QUERY_LOG_TTL_MINUTES` is unset or invalid. */
export const DEFAULT_QUERY_LOG_TTL_MINUTES = 15;

/** Default query-log freshness in milliseconds. */
export const QUERY_LOG_TTL_MS = DEFAULT_QUERY_LOG_TTL_MINUTES * 60 * 1000;

/**
 * Query-log freshness in milliseconds from `JOBS_QUERY_LOG_TTL_MINUTES` (a
 * positive integer), else {@link QUERY_LOG_TTL_MS}.
 *
 * Read when the query log service is constructed rather than at import, so a
 * value from `.env` (loaded by `ConfigModule` after the imports run) counts.
 */
export function queryLogTtlMs(
  raw: string | undefined = process.env.JOBS_QUERY_LOG_TTL_MINUTES,
): number {
  const minutes = Number(raw);
  if (raw === undefined || raw.trim() === '' || !Number.isInteger(minutes)) {
    return QUERY_LOG_TTL_MS;
  }
  return minutes > 0 ? minutes * 60 * 1000 : QUERY_LOG_TTL_MS;
}

/**
 * Default max posting age in days (`JOBS_MAX_POSTING_AGE_DAYS`, see
 * {@link maxPostingAgeDays}).
 */
export const DEFAULT_MAX_POSTING_AGE_DAYS = 30;

/**
 * The max posting age in days: `JOBS_MAX_POSTING_AGE_DAYS` (a positive
 * number), else {@link DEFAULT_MAX_POSTING_AGE_DAYS}. It keeps paid quota
 * on recent jobs, and decides nothing else about what is stored or shown
 * (the search service stores what a provider returns whatever its age,
 * and the board and every search show open jobs of every age):
 * - the paid APIs bring in jobs this recent only: OpenWeb Ninja
 *   (`date_posted`) and Jobven (`postedAfter`) ask for no older one, and
 *   Reed returns none of the older results it gets;
 * - a search asks a provider whose pages cost a request for a further
 *   page only after a page with a posting this recent
 *   (`JobSearchService`), as a provider without a date window (SerpAPI)
 *   answers older jobs on later pages; a page of stored postings (the
 *   board index) costs nothing and never ends the paging by its age;
 * - the board index job fetches the texts of board jobs this recent (or
 *   undated) first, and its warm check waits for those only
 *   (`BoardRefresher`).
 *
 * Read when a service or provider is constructed rather than at import, so
 * a value from `.env` (loaded by `ConfigModule` after the imports run)
 * counts.
 */
export function maxPostingAgeDays(
  raw: string | undefined = process.env.JOBS_MAX_POSTING_AGE_DAYS,
): number {
  const days = Number(raw);
  return Number.isFinite(days) && days > 0
    ? days
    : DEFAULT_MAX_POSTING_AGE_DAYS;
}

/** Query-log rows older than this are deleted by the daily maintenance job. */
export const QUERY_LOG_RETENTION_DAYS = 7;

/**
 * A posting not seen for this long (the seen rule, `posting-seen.ts`) that
 * no board lists and no user's feed holds is deleted by the daily
 * maintenance job.
 */
export const POSTING_RETENTION_DAYS = 90;

/** A posting posted longer ago than this is "May be closed" (D12). */
export const STALE_POSTED_DAYS = 90;

/**
 * A posting not seen for this long (the seen rule, `posting-seen.ts`) is
 * "May be closed" (D12).
 */
export const STALE_UNSEEN_DAYS = 14;

/** The default feed hides postings posted longer ago than this. */
export const DEFAULT_MAX_AGE_DAYS = 60;
