import type { JobPosting } from '@prisma/client';
import { JobListing, SearchQuery } from '../types/job.types';

/**
 * The end user a search is made for, from the HTTP request that started it.
 * Some providers (Careerjet) require it with every search. Passed in
 * memory only: never stored or logged.
 */
export interface SearchClient {
  /** The end user's IP address. */
  ip: string;
  /** The end user's browser User-Agent. */
  userAgent: string;
}

/** What the search service knows when it plans a provider's searches. */
export interface SearchPlanContext {
  /** Whether the search has an end user ({@link ProviderCallOptions.client}). */
  hasClient: boolean;
}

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
  /**
   * The end user the search is for, when the search was started by an
   * HTTP request (see {@link JobProvider.requiresClient}).
   */
  client?: SearchClient;
}

/** How a provider pages through results ({@link JobProvider.searchPage}). */
export interface ProviderPaging {
  /** Jobs per page, as the provider returns them. */
  pageSize: number;
  /**
   * Most pages one search may read; `JOBS_MAX_PAGES_PER_QUERY` caps it for
   * every provider.
   */
  maxPages: number;
}

/** Options of {@link JobProvider.searchPage}: the call options and the page. */
export interface ProviderPageOptions extends ProviderCallOptions {
  /** 1-based page number. */
  page: number;
}

/** One page of a provider search. */
export interface ProviderPage {
  listings: JobListing[];
  /**
   * The stored postings the page was read from, one per listing in the
   * same order, when the provider answers from the catalog (a warm board
   * site): the search uses them as they are, with no upsert.
   */
  postings?: JobPosting[];
  /**
   * Whether the provider has results after this page, read from its raw
   * response: before any provider-side filtering (a country check, a
   * skipped job type), so a filtered-out page still lets paging go on.
   */
  hasMore: boolean;
  /**
   * The newest posting date on the raw page, before provider-side
   * filtering, when the provider reads dates: whether the page is recent
   * enough to read the next one is judged on it.
   */
  newestPostedAt?: Date;
  /**
   * true when the provider knows the page is not its whole answer (a feed
   * still loading or failed, details left out, jobs withheld for lack of
   * credits). Its listings are kept, but the search is not query-logged,
   * so the next search asks again.
   */
  incomplete?: boolean;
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
   * true only when the terms allow passing postings on, or say nothing
   * about it: their public pages may be indexed and carry JobPosting
   * structured data (the frontend also asks for a complete description and
   * an open job). Otherwise (the default, for a source no provider
   * describes too) they get neither.
   */
  syndicationAllowed: boolean;
}

/**
 * Contract for job board provider implementations.
 * Each provider (Himalayas, the dev fixture provider, ...) implements this
 * interface to normalize job search results into a unified JobListing shape.
 *
 * Besides `source`, `search` and `getJob`, a provider declares optional
 * traits (search filters, query-log TTL, attribution, syndication, public
 * board, metering, end-user requirement, paging); {@link providerTraits} resolves them with
 * their defaults, in one place. `canSearch` says per search whether a
 * request would be made.
 *
 * Providers throw {@link JobProviderError} on failure instead of returning an
 * empty result, so the search service can report outages as `degraded`.
 */
export interface JobProvider {
  /**
   * Lowercase source id, unique across registered providers (e.g. `"himalayas"`).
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
   * true when the provider's terms allow syndicating its postings (for
   * example to Google Jobs) or are silent on it; false when they forbid it,
   * or the postings are other sites' content whose terms do (the terms
   * checked are in `job-apis/`, 2026-11-08). Default false: only an
   * explicit true allows it, so a provider that forgets the trait fails
   * closed.
   */
  readonly syndicationAllowed?: boolean;

  /**
   * false keeps the provider out of the public board search (the anonymous
   * `/jobs` page), for example when every request spends a metered quota.
   * Dashboard search runs still use it. Default true.
   */
  readonly publicBoard?: boolean;

  /**
   * true when every request spends a limited allowance (a monthly quota or
   * credits, free plans included). A search run's `refresh` does not
   * bypass the query log for it, and a run reads its search's partial
   * entry too, so a search cut short is not fetched again within the
   * provider's TTL. Default false.
   */
  readonly metered?: boolean;

  /**
   * true when the provider can only search for an identified end user
   * ({@link ProviderCallOptions.client}): searches without one (a run
   * recovered after a restart) skip it, so nothing empty is logged for it.
   * Default false.
   */
  readonly requiresClient?: boolean;

  /**
   * ISO 4217 code of the salaries a provider gives without a currency,
   * when its documentation or samples prove one; unset (no default) for
   * every provider today. A listing with a salary and no currency is
   * stored in it.
   */
  readonly defaultSalaryCurrency?: string;

  /**
   * true when the provider's own search also answers jobs whose title has
   * none of the query's words (a match in the description only): a search
   * shows only its listings whose title has a word of the search, of any
   * of its queries (`sharesSearchWord`; a query in a script it cannot
   * read, such as Greek, is not checked). Default false: its answer is
   * shown as it is.
   */
  readonly looseSearch?: boolean;

  /**
   * Whether `search` would make a request for this query at all (default
   * true). A provider that answers some searches without one (a country it
   * has no site for) says so here, so those searches are neither run,
   * logged, nor counted as provider calls or against budgets.
   */
  canSearch?(query: SearchQuery, context: SearchPlanContext): boolean;

  /**
   * How the provider pages through results; set together with
   * {@link searchPage}. Without it every search is one request.
   */
  readonly paging?: ProviderPaging;

  /**
   * One page of a search ({@link paging}), with whether more follow. Page 1
   * is what {@link search} returns.
   */
  searchPage?(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage>;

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

/** A provider's traits with their defaults applied ({@link providerTraits}). */
export interface ProviderTraits {
  /** The search filters it honours. Default: every {@link ProviderSearchFilter}. */
  searchFilters: readonly ProviderSearchFilter[];
  /** Its query-log freshness, when it sets one (else the log's own TTL). */
  queryLogTtlMs?: number;
  /** The source to credit; null (the default) when none, a blank name too. */
  attributionName: string | null;
  /** Whether its postings may be syndicated. Default false (only an explicit true). */
  syndicationAllowed: boolean;
  /** Whether the public board searches it. Default true. */
  publicBoard: boolean;
  /** Whether every request spends a limited allowance. Default false. */
  metered: boolean;
  /** Whether it can only search for an identified end user. Default false. */
  requiresClient: boolean;
  /** Currency of its salaries that come without one; undefined when unknown. */
  defaultSalaryCurrency?: string;
  /** Whether a search keeps only its listings whose title has a query word. Default false. */
  looseSearch: boolean;
  /** How it pages; undefined (one request per search) unless it has `searchPage`. */
  paging?: ProviderPaging;
}

/**
 * The traits of a provider with the defaults of its unset optional
 * members; the defaults of an unknown provider for `undefined`.
 */
export function providerTraits(provider?: JobProvider): ProviderTraits {
  const name = provider?.attributionName?.trim();
  return {
    searchFilters: provider?.supportedSearchFilters ?? PROVIDER_SEARCH_FILTERS,
    queryLogTtlMs: provider?.queryLogTtlMs,
    attributionName: name ? name : null,
    syndicationAllowed: provider?.syndicationAllowed === true,
    publicBoard: provider?.publicBoard !== false,
    metered: provider?.metered === true,
    requiresClient: provider?.requiresClient === true,
    defaultSalaryCurrency:
      provider?.defaultSalaryCurrency?.trim().toUpperCase() || undefined,
    looseSearch: provider?.looseSearch === true,
    paging: provider?.searchPage ? provider.paging : undefined,
  };
}
