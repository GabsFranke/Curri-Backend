import { JobListing } from './job.types';

/**
 * Match quality tier derived from an overall match percentage.
 *
 * Thresholds mirror the `MatchBadge` colour bands used by the UI:
 * green (`strong`), amber (`moderate`), red (`weak`).
 */
export type MatchTier = 'strong' | 'moderate' | 'weak';

/**
 * Inclusive lower bounds (overall match percentage, 0-100) for each tier.
 * Anything below {@link MATCH_TIER_THRESHOLDS.moderate} is `weak`.
 */
export const MATCH_TIER_THRESHOLDS = {
  strong: 80,
  moderate: 60,
} as const;

/**
 * Resolves the {@link MatchTier} for an overall match percentage.
 *
 * @param overallPercentage - Overall match score (0-100)
 */
export function toMatchTier(overallPercentage: number): MatchTier {
  if (overallPercentage >= MATCH_TIER_THRESHOLDS.strong) {
    return 'strong';
  }
  if (overallPercentage >= MATCH_TIER_THRESHOLDS.moderate) {
    return 'moderate';
  }
  return 'weak';
}

/**
 * Filters applied *after* provider fan-out, deduplication and hidden-job
 * removal.
 *
 * These are deliberately separate from {@link JobSearchFilters}, which is
 * carried on each {@link SearchQuery} and forwarded to the provider API.
 * Provider-side filters reduce what is fetched; these narrow what is returned.
 */
export interface JobSearchPostFilters {
  /**
   * `true` keeps only remote listings, `false` keeps only non-remote listings,
   * `undefined` applies no remote filter.
   *
   * @remarks
   * Providers expose no reliable remote boolean on the normalized
   * {@link JobListing}, so remoteness is inferred from the location and title
   * text. See {@link JobSearchService.isRemoteListing}.
   */
  remote?: boolean;
  /** Keep listings whose salary range reaches at least this amount. */
  salaryMin?: number;
  /** Keep listings whose salary range starts at or below this amount. */
  salaryMax?: number;
  /** Keep listings from these sources only (case-insensitive). */
  sources?: string[];
  /**
   * Keep listings in this match tier only.
   *
   * Requires {@link JobSearchOptions.matchScoreResolver}; search runs before
   * (and independently of) scoring, so the service cannot derive scores itself.
   */
  matchTier?: MatchTier;
}

/**
 * Per-call options for {@link JobSearchService.search}.
 */
export interface JobSearchOptions {
  /** Post-search filters. */
  filters?: JobSearchPostFilters;
  /** Zero-based index of the first returned listing. Default `0`. */
  offset?: number;
  /**
   * Maximum number of listings to return.
   * Default {@link DEFAULT_PAGE_SIZE}, clamped to {@link MAX_PAGE_SIZE}.
   */
  limit?: number;
  /**
   * Per-provider-call timeout in milliseconds.
   * Default {@link DEFAULT_PROVIDER_TIMEOUT_MS}.
   */
  providerTimeoutMs?: number;
  /**
   * Supplies the overall match percentage (0-100) for a listing, enabling
   * {@link JobSearchPostFilters.matchTier}. Return `undefined` for unscored
   * listings — they are excluded when a tier filter is active.
   */
  matchScoreResolver?: (job: JobListing) => number | undefined;
}

/** A single provider/query pair that failed during fan-out. */
export interface JobSearchProviderFailure {
  /** Provider class name (e.g. `"JSearchProvider"`). */
  provider: string;
  /** The query string that failed. */
  query: string;
  /** Failure reason, suitable for logs. */
  reason: string;
}

/**
 * Aggregated result of a multi-query, multi-provider job search.
 */
export interface JobSearchResponse {
  /** The requested page of listings. */
  jobs: JobListing[];
  /** Total listings matching the search after filtering, before pagination. */
  total: number;
  /** Zero-based offset this page starts at. */
  offset: number;
  /** Effective page size used (after clamping). */
  limit: number;
  /** Whether listings exist beyond this page. */
  hasMore: boolean;
  /**
   * `true` when at least one provider/query pair failed, meaning results are
   * incomplete. Callers may surface this as a partial-results warning.
   */
  degraded: boolean;
  /** Details of every failed provider/query pair. */
  failures: JobSearchProviderFailure[];
}

/** Default page size when {@link JobSearchOptions.limit} is omitted. */
export const DEFAULT_PAGE_SIZE = 20;

/** Hard upper bound on page size, enforced for all callers. */
export const MAX_PAGE_SIZE = 50;

/** Default per-provider-call timeout. */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 15_000;
