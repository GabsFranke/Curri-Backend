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
   * The provider's {@link JobListing.isRemote} flag is used when present;
   * otherwise remoteness is inferred from the location and title text. See
   * {@link JobSearchService.isRemoteListing}.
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
 * Result ordering.
 *
 * - `relevance`: provider order (registration order, then query order).
 * - `date`: newest `postedDate` first.
 * - `match`: highest stored match score first, unscored listings last.
 */
export type JobSort = 'relevance' | 'date' | 'match';

/** Identifies one listing by its provider source and external job id. */
export interface JobRef {
  source: string;
  jobId: string;
}

/**
 * Options for {@link JobSearchService.aggregate}.
 */
export interface JobAggregateOptions {
  /** `true` bypasses the per-(provider, query) search cache. */
  refresh?: boolean;
  /**
   * Per-provider-call timeout in milliseconds.
   * Default {@link DEFAULT_PROVIDER_TIMEOUT_MS}.
   */
  providerTimeoutMs?: number;
}

/**
 * Fan-out output before post-search filters, sorting and pagination.
 */
export interface JobAggregateResult {
  /** Deduplicated listings with the user's hidden jobs removed. */
  listings: JobListing[];
  /** `true` when at least one provider/query pair failed. */
  degraded: boolean;
  /** Details of every failed provider/query pair. */
  failures: JobSearchProviderFailure[];
}

/** Options for {@link JobSearchService.resolveJobs}. */
export interface ResolveJobsOptions {
  /**
   * When `false`, refs are resolved from the in-memory listing cache only and
   * no provider call is made. Default `true`.
   */
  allowProviderFetch?: boolean;
  /**
   * The user the lookups are made for: provider calls count toward this
   * user's provider budget. Omit for anonymous lookups.
   */
  userId?: string;
}

/** Output of {@link JobSearchService.resolveJobs}. */
export interface ResolveJobsResult {
  /**
   * Resolved listings in input order, one per distinct listing. Two refs that
   * point at the same merged listing yield it once.
   */
  found: JobListing[];
  /**
   * Refs that could not be resolved: unknown source, not in the cache and
   * not found upstream, or the provider call failed.
   */
  missing: JobRef[];
}

/** One page of already-filtered listings. */
export interface JobPage {
  jobs: JobListing[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
}

/**
 * Per-call options for {@link JobSearchService.search}.
 */
export interface JobSearchOptions {
  /** Post-search filters. */
  filters?: JobSearchPostFilters;
  /** Result ordering. Default `relevance`. */
  sort?: JobSort;
  /** `true` bypasses the per-(provider, query) search cache. */
  refresh?: boolean;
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
   * {@link JobSearchPostFilters.matchTier} and the `match` sort. Return
   * `undefined` for unscored listings: they are excluded when a tier filter is
   * active and sorted last by `match`.
   */
  matchScoreResolver?: (job: JobListing) => number | undefined;
}

/**
 * Why a provider/query pair failed, as reported to clients. The upstream
 * detail is only logged.
 *
 * - `timeout`: the provider did not answer in time.
 * - `rate_limited`: the provider answered HTTP 429.
 * - `not_configured`: the provider lacks configuration, or none is registered.
 * - `unavailable`: any other failure.
 */
export type ProviderFailureReason =
  | 'timeout'
  | 'rate_limited'
  | 'unavailable'
  | 'not_configured';

/** A single provider/query pair that failed during fan-out. */
export interface JobSearchProviderFailure {
  /** Provider source id (e.g. `"jsearch"`). */
  provider: string;
  /** The query string that failed. */
  query: string;
  /** Failure code; the detailed cause is in the server logs only. */
  reason: ProviderFailureReason;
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

/**
 * Default per-provider-call timeout, counted from when the call is queued.
 * JSearch answers in 6 to 8 seconds and spaces request starts about a second
 * apart, so the last of a 7-query search starts after ~7s and needs headroom.
 */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;
