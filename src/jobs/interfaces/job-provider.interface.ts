import { JobListing, SearchQuery } from '../types/job.types';

/** Per-call options the search service passes to a provider. */
export interface ProviderCallOptions {
  /**
   * Aborted when the caller stops waiting (the per-call timeout fired).
   * Providers pass it to their HTTP client and stop retrying once aborted.
   */
  signal?: AbortSignal;
  /**
   * Epoch ms at which the caller stops waiting (when `signal` will abort).
   * A provider that queues requests refuses one that could not start by
   * then instead of holding a turn for it.
   */
  deadline?: number;
}

/**
 * Search filters a provider can apply on its side: the candidate's country
 * (`filters.country`) and remote-only (`filters.remote === true`).
 */
export const PROVIDER_SEARCH_FILTERS = ['country', 'remote'] as const;
export type ProviderSearchFilter = (typeof PROVIDER_SEARCH_FILTERS)[number];

/**
 * How a provider's postings may be shown and passed on (contract L4),
 * resolved with defaults from the optional {@link JobProvider} members.
 */
export interface ProviderListingTerms {
  /**
   * Source to credit wherever one of its postings is shown in detail ("Job
   * data from X", "View on X"), or null when none is required.
   */
  attributionName: string | null;
  /**
   * false when the terms forbid passing postings on: their public pages get
   * no JobPosting structured data and are not indexed.
   */
  syndicationAllowed: boolean;
}

/**
 * Contract for job board provider implementations.
 * Each provider (Himalayas, the dev fixture provider, ...) implements this
 * interface to normalize job search results into a unified JobListing shape.
 *
 * Providers throw {@link JobProviderError} on failure instead of returning an
 * empty result, so the search service can report outages as `degraded`.
 */
export interface JobProvider {
  /**
   * Lowercase source id, unique across registered providers (e.g. `"jsearch"`).
   * Every listing the provider returns carries this value in `source`.
   */
  readonly source: string;

  /**
   * The search filters this provider honours. Only these reach its search
   * calls and its query-log keys, so a filter it ignores neither splits its
   * cache nor costs another call. Default: every {@link ProviderSearchFilter}.
   */
  readonly supportedSearchFilters?: readonly ProviderSearchFilter[];

  /**
   * How long a fetched (query, filters) stays fresh in the shared query log.
   * Default: the log TTL (`JOBS_QUERY_LOG_TTL_MINUTES`, 15 minutes).
   */
  readonly queryLogTtlMs?: number;

  /**
   * Source the provider's terms require crediting next to its postings.
   * Default: none.
   */
  readonly attributionName?: string;

  /**
   * false when the provider's terms forbid syndicating its postings (for
   * example to Google Jobs). Default true.
   */
  readonly syndicationAllowed?: boolean;

  /**
   * false keeps the provider out of the public board search (the anonymous
   * `/jobs` page), for example when every request spends a metered quota.
   * Dashboard search runs still use it. Default true.
   */
  readonly publicBoard?: boolean;

  /**
   * Search for jobs using the provider's API.
   *
   * @param query - The search query with optional filters and provider config
   * @param options - Abort signal of the caller's timeout
   * @returns Normalized JobListing array (empty when nothing matched)
   * @throws JobProviderError when the call fails
   */
  search(
    query: SearchQuery,
    options?: ProviderCallOptions,
  ): Promise<JobListing[]>;

  /**
   * Fetch one job by the provider's external id.
   *
   * @param externalId - The id the provider issued (`JobListing.id`)
   * @param options - Abort signal of the caller's timeout
   * @returns The listing, or `null` when the provider does not know the id
   * @throws JobProviderError when the call fails
   */
  getJob(
    externalId: string,
    options?: ProviderCallOptions,
  ): Promise<JobListing | null>;
}
