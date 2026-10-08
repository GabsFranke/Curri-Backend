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

/** Query-log rows older than this are deleted by the daily maintenance job. */
export const QUERY_LOG_RETENTION_DAYS = 7;

/** A posting posted longer ago than this is "May be closed" (D12). */
export const STALE_POSTED_DAYS = 30;

/** A posting no provider returned for this long is "May be closed" (D12). */
export const STALE_UNSEEN_DAYS = 14;

/** The default feed hides postings posted longer ago than this. */
export const DEFAULT_MAX_AGE_DAYS = 60;

/** Lease of a billed query suggestion in flight. */
export const SUGGEST_LOCK_MS = 120_000;

/** Lease of a CV tailor in flight for one posting. */
export const TAILOR_LOCK_MS = 120_000;
