import type { JobPosting } from '@prisma/client';
import type { SearchClient } from '../interfaces/job-provider.interface';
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
 * Anything below {@link MATCH_TIER_THRESHOLDS.moderate} is `weak`. The
 * match judge's own anchors: 80 or more, a strong applicant who would
 * likely get an interview; 60 to 79, plausible.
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
 * Seniority levels derived from a posting title at upsert (see
 * `classifySeniority`), most junior first. Stored in
 * `job_postings.seniority`.
 */
export const SENIORITIES = [
  'intern',
  'entry',
  'mid',
  'senior',
  'lead',
  'director',
] as const;
export type Seniority = (typeof SENIORITIES)[number];

/**
 * Filters applied *after* the provider fetch and deduplication.
 *
 * These are deliberately separate from {@link JobSearchFilters}, which is
 * carried on each {@link SearchQuery}: only its `remote: true` reaches the
 * provider (and the query-log key). These narrow what is returned.
 */
export interface JobSearchPostFilters {
  /**
   * `true` keeps only remote listings, `false` keeps only non-remote listings,
   * `undefined` applies no remote filter.
   *
   * @remarks
   * Listings read from `job_postings` always carry `isRemote`: the provider
   * flag, else the value inferred from location and title at upsert (see
   * `inferRemote`).
   */
  remote?: boolean;
  /** Keep listings whose salary range reaches at least this amount. */
  salaryMin?: number;
  /** Keep listings whose salary range starts at or below this amount. */
  salaryMax?: number;
  /** Keep listings from these sources only (case-insensitive). */
  sources?: string[];
}

/**
 * Result ordering.
 *
 * - `relevance`: provider order (registration order, then query order).
 * - `date`: newest `postedDate` first.
 */
export type JobSort = 'relevance' | 'date';

/** Options for {@link JobSearchService.fetchPostings}. */
export interface FetchPostingsOptions {
  /** `true` bypasses the query log: every (provider, query) is fetched. */
  refresh?: boolean;
  /**
   * The user whose per-provider budget pays for pages after the first
   * (dashboard runs); without one, only the page caps limit paging.
   */
  budgetUserId?: string;
  /**
   * The end user the search is for (never stored or logged). Providers
   * that require one are skipped without it.
   */
  client?: SearchClient;
  /**
   * Per-provider-call timeout in milliseconds.
   * Default {@link DEFAULT_PROVIDER_TIMEOUT_MS}.
   */
  providerTimeoutMs?: number;
  /**
   * Called with the postings and copies of what has settled so far, as the
   * tasks answer (each task's first page, then its further pages), shaped
   * as the final result's. At most one call runs at a time and one starts
   * at most every `PARTIAL_RESULTS_INTERVAL_MS`, the first at once;
   * answers that come meanwhile are folded into the next call. No call
   * starts or is running once `fetchPostings` resolves, and the final
   * result is the same with or without it. A call that rejects is logged
   * and never fails the search.
   */
  onPartial?: (
    partial: Pick<FetchPostingsResult, 'postings' | 'copies'>,
  ) => Promise<void>;
}

/** Output of {@link JobSearchService.fetchPostings}. */
export interface FetchPostingsResult {
  /**
   * Deduplicated postings in round-robin order (the first pages of every
   * task, then the second pages, and so on). Of a job's copies the first in
   * task order survives (provider registration order, then query order,
   * then provider order within one result), at the rank of its best placed
   * copy, except that a remote copy of unknown reach gives way to a later
   * copy that states its reach (the dedup's rule 3).
   */
  postings: JobPosting[];
  /**
   * Ids of the other stored postings merged into a kept one (the same job
   * from another provider), by kept posting id; kept postings without
   * merged copies are absent.
   */
  copies: Record<string, string[]>;
  /** Provider requests made: the query-log misses, failed ones included. */
  providerCalls: number;
  /** Details of every failed provider/query pair. */
  failures: JobSearchProviderFailure[];
  /**
   * Provider/query pairs that succeeded: query-log hits and provider
   * answers, with or without jobs. A pair skipped because its provider's
   * allowance is used up is neither here nor in `failures`.
   */
  succeededTasks: number;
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
export interface JobSearchOptions extends FetchPostingsOptions {
  /** Post-search filters. */
  filters?: JobSearchPostFilters;
  /** Result ordering. Default `relevance`. */
  sort?: JobSort;
  /** Zero-based index of the first returned listing. Default `0`. */
  offset?: number;
  /**
   * Maximum number of listings to return.
   * Default {@link DEFAULT_PAGE_SIZE}, clamped to {@link MAX_PAGE_SIZE}.
   */
  limit?: number;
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
  'timeout' | 'rate_limited' | 'unavailable' | 'not_configured';

/** A single provider/query pair that failed during fan-out. */
export interface JobSearchProviderFailure {
  /** Provider source id (e.g. `"himalayas"`). */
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
   * `true` when at least one provider/query pair failed for a reason other
   * than `not_configured`, meaning results are incomplete. Callers may
   * surface this as a partial-results warning. A `not_configured` failure
   * is a server configuration fault: it is only logged.
   */
  degraded: boolean;
  /**
   * `true` when something failed and no provider/query pair succeeded (here
   * `not_configured` counts as failed), so no job could be fetched at all:
   * an outage, not "nothing matched".
   */
  unavailable: boolean;
  /** Details of every failed provider/query pair. */
  failures: JobSearchProviderFailure[];
}

/** Default page size when {@link JobSearchOptions.limit} is omitted. */
export const DEFAULT_PAGE_SIZE = 20;

/** Hard upper bound on page size, enforced for all callers. */
export const MAX_PAGE_SIZE = 50;

/**
 * Default per-provider-call timeout, counted from when the call is queued.
 * Kept short for callers that hold an HTTP request open (the public board,
 * one query). JSearch (now deprecated) answered in 6 to 8 seconds.
 */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;

/**
 * Per-provider-call timeout of a background search run, counted from when the
 * call is queued. Nobody waits on an open request (the run is polled), so the
 * budget fits one retry of a request to JSearch (now deprecated) that hung
 * for its whole 20 s attempt timeout: the last of 10 queries waits ~10 s
 * for its request slot, then 20 s, a 1 s backoff and a second 6 to 8 s
 * attempt. With 30 s that retry was always cut off and the run ended
 * `partial`.
 */
export const SEARCH_RUN_PROVIDER_TIMEOUT_MS = 60_000;
