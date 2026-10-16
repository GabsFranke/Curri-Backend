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
 * Default age (`JOBS_MAX_POSTING_AGE_DAYS`) past which a fetched listing is
 * dropped before it is stored; undated listings are kept.
 */
export const DEFAULT_MAX_POSTING_AGE_DAYS = 30;

/**
 * The age in days past which a fetched listing is dropped before it is
 * stored: `JOBS_MAX_POSTING_AGE_DAYS` (a positive number), else
 * {@link DEFAULT_MAX_POSTING_AGE_DAYS}. Shared by the search service and
 * the providers that spend no request on jobs it would drop.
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
export const STALE_POSTED_DAYS = 30;

/**
 * A posting not seen for this long (the seen rule, `posting-seen.ts`) is
 * "May be closed" (D12).
 */
export const STALE_UNSEEN_DAYS = 14;

/** The default feed hides postings posted longer ago than this. */
export const DEFAULT_MAX_AGE_DAYS = 60;
