import { LoggerService } from '../../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderPaging,
  ProviderSearchFilter,
} from '../../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../../types/job.types';
import { isCountryCode } from '../../countries/countries.util';
import { JobProviderError } from '../../errors/job-errors';
import { newestDate } from '../../postings/listing-normalizers';
import { maxPostingAgeDays } from '../../postings/posting.constants';
import {
  FailedResponse,
  FailureVerdict,
  ProviderHttpClient,
  readNonNegativeInt,
  refusalReason,
} from '../http/provider-http-client';
import { ProviderAllowance } from '../provider-allowance';
import {
  JSearchJob,
  jsearchListing,
  jsearchPostedDate,
} from './jsearch-job.mapping';

/** Origin of every OpenWeb Ninja API; each API is a path under it. */
export const OPENWEBNINJA_BASE_URL = 'https://api.openwebninja.com';

/**
 * Query-log freshness when `OPENWEBNINJA_QUERY_TTL_MS` is unset or invalid:
 * every request spends the API's monthly quota and nothing is cached
 * upstream, so a query is fetched once a day.
 */
export const DEFAULT_OPENWEBNINJA_QUERY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Per-attempt timeout. OpenWeb Ninja's gateway answers 504 after about 30 s
 * (Glassdoor did, live) and live pages took 2 to 19 s; a dashboard search
 * run waits `SEARCH_RUN_PROVIDER_TIMEOUT_MS` (60 s) per search, its pages
 * and retries included, which is why the slower sources read fewer pages.
 * An attempt that times out is not retried.
 */
export const OPENWEBNINJA_REQUEST_TIMEOUT_MS = 28_000;

/**
 * Default minimum gap between request starts, per source. The APIs give no
 * rate limit; override with `OPENWEBNINJA_MIN_INTERVAL_MS` (0 disables
 * spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

/** A 429 whose reason names the quota: a used-up quota, whatever else it says. */
const QUOTA = /quota/i;

/** A 429 whose reason reads as a short rate limit rather than a used-up quota. */
const RATE_LIMIT = /rate.?limit|per second|too many requests/i;

/** The posting-date windows every OpenWeb Ninja job search takes. */
export type PostedWindow = 'today' | '3days' | 'week' | 'month' | 'all';

/**
 * The narrowest `date_posted` window that holds every posting up to
 * `maxAgeDays` old (`JOBS_MAX_POSTING_AGE_DAYS`, 30 by default: `month`),
 * so no request is spent on postings the search service drops; `all` past
 * 30 days.
 */
export function postedWindow(maxAgeDays: number): PostedWindow {
  if (maxAgeDays <= 1) {
    return 'today';
  }
  if (maxAgeDays <= 3) {
    return '3days';
  }
  if (maxAgeDays <= 7) {
    return 'week';
  }
  return maxAgeDays <= 30 ? 'month' : 'all';
}

/**
 * The verdict on a failed OpenWeb Ninja request. Every API documents 429
 * as "Quota exhausted" (ZipRecruiter: "Quota exhausted or rate limit
 * hit"): a 429 whose reason names a rate limit and not the quota is
 * `throttled`, any other `quota_exhausted` (no refill time is given).
 */
export function openWebNinjaVerdict({
  status,
  data,
}: FailedResponse): FailureVerdict | undefined {
  if (status !== 429) {
    return undefined;
  }
  const said = refusalReason(data);
  if (said && RATE_LIMIT.test(said) && !QUOTA.test(said)) {
    return { kind: 'throttled' };
  }
  return {
    kind: 'quota_exhausted',
    reason: said ? `request quota used up: ${said}` : 'request quota used up',
  };
}

/** One search as an OpenWeb Ninja source sends it. */
export interface OpenWebNinjaSearch {
  /** The query text, trimmed. */
  text: string;
  /** The Location's ISO code; absent when the search has none. */
  country?: string;
  /** Whether only remote jobs are asked for. */
  remote: boolean;
  /** The posting-date window ({@link postedWindow}). */
  window: PostedWindow;
  /** 1-based page. */
  page: number;
}

/** What tells one OpenWeb Ninja source from the others. */
export interface OpenWebNinjaSource {
  /** Source id of its listings, e.g. `indeed`. */
  source: string;
  /** Name in messages and logs, e.g. `Indeed (OpenWeb Ninja)`. */
  label: string;
  /** Path of the search endpoint, API included: `/realtime-indeed-data/search`. */
  searchPath: string;
  /** Paging of a search; without it every search is one request. */
  paging?: ProviderPaging;
}

/**
 * A job source read through OpenWeb Ninja (`OPENWEBNINJA_API_KEY`, one key
 * for every OpenWeb Ninja API; metered: every page returned spends a
 * request of the API's monthly quota, so none is on the public board).
 *
 * Each subclass is one source (Indeed, LinkedIn, Google Jobs, Bing, Monster,
 * ZipRecruiter, Glassdoor): it says which endpoint it searches
 * ({@link OpenWebNinjaSource}), the parameters of one search
 * ({@link searchParams}), the jobs of a response ({@link jobsOf}; by default
 * the `data` array) and how one becomes a listing ({@link listingOf}; by
 * default the JSearch job object every source but Glassdoor returns, see
 * {@link jsearchListing}). Every search carries the Location as the
 * source takes it (a country code, a country name, or both), the remote
 * filter, and a `date_posted` window of `JOBS_MAX_POSTING_AGE_DAYS`
 * ({@link postedWindow}). A search with no Location sends no country, so
 * the API's default market applies (the US); dashboard search runs always
 * have a Location. `getJob` always returns null: a lookup by id would
 * spend the quota.
 *
 * The postings are other sites' (Indeed's, LinkedIn's...), read by a third
 * party, hence `syndicationAllowed: false`.
 *
 * Quota: there is no limit of our own; a 429 (see
 * {@link openWebNinjaVerdict}) pauses the source through its
 * {@link ProviderAllowance} for the recheck wait (`canSearch` is false
 * meanwhile, logged once, never shown to the user). Each source has its
 * own allowance, so when an API's quota runs out each of its sources
 * pauses on its own first refused request. A 429 that names a rate limit
 * is waited out and retried; a network error or a 5xx is retried once, a
 * request with no answer in time is not. Other failures are thrown as
 * {@link JobProviderError}: 401 and 403 ("Not subscribed to this API") are
 * `not_configured`, logged once; a 200 whose `status` is not `OK` is
 * `http`. The key travels as the `x-api-key` header (so errors keep no
 * cause) and is blanked out of every message and log line.
 *
 * @remarks
 * Environment variables, shared by every OpenWeb Ninja source:
 * - `OPENWEBNINJA_API_KEY`: the API key (required)
 * - `OPENWEBNINJA_MIN_INTERVAL_MS`: minimum gap between request starts, per
 *   source (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `OPENWEBNINJA_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_OPENWEBNINJA_QUERY_TTL_MS})
 * - `JOBS_MAX_POSTING_AGE_DAYS`: oldest posting searched, in days
 *   ({@link maxPostingAgeDays}, shared with the search service)
 * - `JOBS_PROVIDER_QUOTA_RECHECK_MS`: pause when the quota is used up (see
 *   {@link ProviderAllowance})
 */
export abstract class OpenWebNinjaProvider implements JobProvider {
  readonly source: string;
  readonly syndicationAllowed = false;
  /** Every request spends the monthly quota: dashboard runs only. */
  readonly publicBoard = false;
  readonly metered = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs: number;
  readonly paging?: ProviderPaging;

  protected readonly logger: LoggerService;
  protected readonly label: string;
  private readonly searchPath: string;
  private readonly apiKey: string;
  private readonly window: PostedWindow;
  private readonly allowance: ProviderAllowance;
  private readonly http: ProviderHttpClient;

  protected constructor(spec: OpenWebNinjaSource, loggerContext: string) {
    this.source = spec.source;
    this.label = spec.label;
    this.searchPath = spec.searchPath;
    this.paging = spec.paging;
    this.logger = new LoggerService(loggerContext);
    this.apiKey = process.env.OPENWEBNINJA_API_KEY?.trim() ?? '';
    this.window = postedWindow(maxPostingAgeDays());
    const ttl = readNonNegativeInt(
      process.env.OPENWEBNINJA_QUERY_TTL_MS,
      DEFAULT_OPENWEBNINJA_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_OPENWEBNINJA_QUERY_TTL_MS;

    this.allowance = new ProviderAllowance(
      spec.source,
      spec.label,
      this.logger,
    );
    this.http = new ProviderHttpClient({
      source: spec.source,
      label: spec.label,
      baseURL: OPENWEBNINJA_BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.OPENWEBNINJA_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      timeoutMs: OPENWEBNINJA_REQUEST_TIMEOUT_MS,
      // The API may bill a request it answers too late.
      retryTimeouts: false,
      requestHeaders: () => ({ 'x-api-key': this.apiKey }),
      // A response body could echo the key.
      secretValues: () => [this.apiKey],
      // A bad key (401) or a key not subscribed to this API (403).
      refusalStatuses: [401, 403],
      logRefusalsOnce: true,
      allowance: this.allowance,
      classifyFailure: openWebNinjaVerdict,
    });
  }

  /**
   * Search jobs on the source.
   *
   * @param query - Query text; `filters.country` (ISO code) searches that
   *   country, `filters.remote` remote jobs only
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings (empty when nothing matched)
   * @throws JobProviderError when the key is missing (`not_configured`),
   *   the quota is used up (`quota_exhausted`), the API refuses the key
   *   (`not_configured`) or fails after the retry, or the response has an
   *   unexpected shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page of {@link search} (page 1 only without {@link paging}).
   * `hasMore` is whether a full page came back; `newestPostedAt` is the
   * newest raw posting date.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    this.assertConfigured();
    const text = query.query.trim();
    const country = countryOf(query);
    if (
      page > (this.paging?.maxPages ?? 1) ||
      !text ||
      !this.searchesIn(country)
    ) {
      return { listings: [], hasMore: false };
    }

    const search: OpenWebNinjaSearch = {
      text,
      remote: query.filters?.remote === true,
      window: this.window,
      page,
    };
    if (country) {
      search.country = country;
    }
    const response = await this.http.get<unknown>(
      this.searchPath,
      this.searchParams(search),
      callOptions,
    );
    const status = fieldOf(response, 'status');
    if (typeof status === 'string' && status !== 'OK') {
      // Only failed responses are redacted by the HTTP client.
      const reason = (refusalReason(response) ?? `status ${status}`)
        .split(this.apiKey)
        .join('[redacted]');
      this.logger.warn(`${this.label} search failed: ${reason}`);
      throw new JobProviderError(
        this.source,
        'http',
        `${this.label} search failed: ${reason}`,
      );
    }
    const jobs = this.jobsOf(response);
    if (!jobs) {
      this.logger.warn(`${this.label} returned unexpected response structure`);
      throw new JobProviderError(
        this.source,
        'invalid_response',
        `${this.label} returned unexpected response structure`,
      );
    }
    if (jobs.length === 0) {
      this.logger.log(
        `${this.label}: no results for "${text}" ${country ? `in ${country}` : 'without a Location'} (page ${page})`,
      );
      return { listings: [], hasMore: false };
    }

    const listings = this.transformJobs(jobs, search);
    if (listings.length === 0) {
      // A changed job shape, not "nothing matched": fail, so it is not query-logged.
      const reason = `none of the ${jobs.length} jobs of the page could be read`;
      this.logger.warn(`${this.label}: ${reason}`);
      throw new JobProviderError(
        this.source,
        'invalid_response',
        `${this.label}: ${reason}`,
      );
    }
    const hasMore =
      this.paging !== undefined && jobs.length >= this.paging.pageSize;
    const newestPostedAt = newestDate(
      jobs.map((job) =>
        job && typeof job === 'object' ? this.postedDateOf(job) : undefined,
      ),
    );
    return newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
  }

  /**
   * Whether a search may be sent: false while the quota is used up, and
   * for a Location the source does not serve ({@link searchesIn}).
   */
  canSearch(query?: SearchQuery): boolean {
    if (query && !this.searchesIn(countryOf(query))) {
      return false;
    }
    return this.allowance.isOpen();
  }

  /** A lookup by id would spend the quota: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /** The query parameters of one search. */
  protected abstract searchParams(
    search: OpenWebNinjaSearch,
  ): Record<string, string>;

  /**
   * Whether the source searches `country` (absent: no Location). Every
   * country by default.
   */
  protected searchesIn(country: string | undefined): boolean {
    void country;
    return true;
  }

  /** The jobs of a response: its `data` array; undefined when there is none. */
  protected jobsOf(response: unknown): unknown[] | undefined {
    const data = fieldOf(response, 'data');
    return Array.isArray(data) ? (data as unknown[]) : undefined;
  }

  /** One job as a listing ({@link jsearchListing}), or null when unusable. */
  protected listingOf(
    job: object,
    search: OpenWebNinjaSearch,
  ): JobListing | null {
    void search;
    return jsearchListing(job as JSearchJob, this.source);
  }

  /** When a raw job was posted ({@link jsearchPostedDate}). */
  protected postedDateOf(job: object): Date | undefined {
    return jsearchPostedDate(job as JSearchJob);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn(
        `OPENWEBNINJA_API_KEY is not set: ${this.label} calls are disabled`,
      );
      throw new JobProviderError(
        this.source,
        'not_configured',
        'OPENWEBNINJA_API_KEY is not set',
      );
    }
  }

  /** The jobs as listings, without repeated ids; unusable jobs are skipped. */
  private transformJobs(
    jobs: unknown[],
    search: OpenWebNinjaSearch,
  ): JobListing[] {
    const listings: JobListing[] = [];
    const ids = new Set<string>();
    for (const job of jobs) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.listingOf(job, search);
      if (!listing) {
        this.logger.debug(
          `${this.label} job without an id, a title or a usable link skipped`,
        );
      } else if (!ids.has(listing.id)) {
        ids.add(listing.id);
        listings.push(listing);
      }
    }
    return listings;
  }
}

/** The query's Location as an ISO code; undefined when it has none. */
function countryOf(query: SearchQuery): string | undefined {
  const country = query.filters?.country;
  return isCountryCode(country) ? country : undefined;
}

/** `value[key]` when `value` is an object; undefined otherwise. */
function fieldOf(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
