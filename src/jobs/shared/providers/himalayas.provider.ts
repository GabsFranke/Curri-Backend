import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderPaging,
  ProviderSearchFilter,
} from '../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../types/job.types';
import { Seniority } from '../../types/job-search.types';
import {
  countryCodeFromName,
  isCountryCode,
} from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  mostJuniorLevel,
  newestDate,
  normalizeLabel,
  numberArray,
  remoteLocationText,
  stringArray,
  stringOr,
} from '../postings/listing-normalizers';
import { htmlToText } from './html-text.util';
import {
  ProviderHttpClient,
  hostOf,
  readNonNegativeInt,
} from './http/provider-http-client';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * Top level of `GET /jobs/api/search`.
 *
 * @see https://himalayas.app/api
 */
interface HimalayasSearchResponse {
  totalCount?: number;
  offset?: number;
  limit?: number;
  jobs?: unknown;
}

/** One job of a search response; every field is read defensively. */
interface HimalayasJob {
  title?: unknown;
  companyName?: unknown;
  description?: unknown;
  excerpt?: unknown;
  employmentType?: unknown;
  minSalary?: unknown;
  maxSalary?: unknown;
  salaryPeriod?: unknown;
  currency?: unknown;
  seniority?: unknown;
  locationRestrictions?: unknown;
  timezoneRestrictions?: unknown;
  pubDate?: unknown;
  expiryDate?: unknown;
  applicationLink?: unknown;
  guid?: unknown;
}

/** Source id of every listing this provider returns. */
export const HIMALAYAS_SOURCE = 'himalayas';

/** Name the Himalayas terms require crediting next to its jobs. */
export const HIMALAYAS_ATTRIBUTION_NAME = 'Himalayas';

/** Full descriptions are kept, capped at this many characters. */
export const HIMALAYAS_MAX_DESCRIPTION_LENGTH = MAX_LISTING_DESCRIPTION_LENGTH;

/**
 * Query-log freshness when `HIMALAYAS_QUERY_TTL_MS` is unset or invalid.
 * Himalayas refreshes its data every 24 hours, so polling more often buys
 * nothing.
 */
export const DEFAULT_HIMALAYAS_QUERY_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Paging of a search: 20 jobs a page (the API's page size), at most 5
 * pages (`JOBS_MAX_PAGES_PER_QUERY` caps it lower by default).
 */
export const HIMALAYAS_PAGING: ProviderPaging = { pageSize: 20, maxPages: 5 };

const DEFAULT_BASE_URL = 'https://himalayas.app';
const SEARCH_PATH = '/jobs/api/search';

/**
 * Default minimum gap between request starts. Himalayas publishes no rate
 * limit but answers 429 past it, so a search's queries are spaced out, and
 * a 429 pauses every request for its `Retry-After` (default 60 s). Override
 * the gap with `HIMALAYAS_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

/** Employment types by normalized label; any other label maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contractor: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/** Employment type of postings that are skipped: unpaid roles. */
const VOLUNTEER = 'volunteer';

/** Himalayas seniority labels by normalized label. */
const SENIORITY_LEVELS: Record<string, Seniority> = {
  intern: 'intern',
  internship: 'intern',
  entrylevel: 'entry',
  midlevel: 'mid',
  senior: 'senior',
  manager: 'lead',
  director: 'director',
  executive: 'director',
};

/**
 * Multipliers that turn a per-period salary into an annual amount.
 * Hourly assumes 2080 working hours (52 weeks of 40 hours), daily 260 days.
 */
const SALARY_PERIOD_TO_ANNUAL: Record<string, number> = {
  annual: 1,
  monthly: 12,
  weekly: 52,
  daily: 260,
  hourly: 2080,
};

/**
 * A Himalayas job page path: `/companies/<company slug>/jobs/<job slug>`,
 * each slug lowercase words joined by single hyphens.
 */
const JOB_PAGE_PATH =
  /^\/companies\/([a-z0-9]+(?:-[a-z0-9]+)*)\/jobs\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/i;

/** Most distinct unknown country names logged; later ones are only dropped. */
const MAX_LOGGED_UNKNOWN_COUNTRIES = 1000;

/** Host of the Himalayas job pages. */
const HIMALAYAS_HOST = 'himalayas.app';

/**
 * The external id of a Himalayas job: its job page path
 * `/companies/<company>/jobs/<job>` as `<company>--<job>`, lowercase (e.g.
 * `canonical--software-developer-backend-saas`). Slugs never contain `--`,
 * so the id is unique per page, stable and URL-safe. `null` when `url` is
 * not a job page on one of `hosts` (default himalayas.app).
 */
export function himalayasJobId(
  url: string,
  hosts: readonly string[] = [HIMALAYAS_HOST],
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!hosts.includes(parsed.hostname.toLowerCase())) {
    return null;
  }
  const match = JOB_PAGE_PATH.exec(parsed.pathname);
  return match ? `${match[1]}--${match[2]}`.toLowerCase() : null;
}

/**
 * Himalayas remote job board provider (free public API, no key).
 *
 * `search` calls `GET /jobs/api/search` with `q` and, when the query has
 * one, the ISO `country` the candidate can work from, 20 jobs a page;
 * `searchPage` reads later pages ({@link HIMALAYAS_PAGING}, `page` 1-based,
 * more while `totalCount` exceeds the pages read). Every job is remote, so `filters.remote` is not a
 * supported search filter. `getJob` always returns null: there is no single-job
 * endpoint, and the public detail page reads the stored posting first.
 *
 * Every job is remote and lists who may apply (`locationRestrictions`
 * country names, empty = worldwide; `timezoneRestrictions` UTC offsets).
 * The terms require a visible link back to the Himalayas job page with
 * Himalayas named as the source, and forbid passing the jobs on to other
 * job sites: hence {@link attributionName} and `syndicationAllowed: false`.
 * Data refreshes once a day, hence the long {@link queryLogTtlMs}.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `HIMALAYAS_API_BASE_URL`: API origin (default https://himalayas.app)
 * - `HIMALAYAS_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `HIMALAYAS_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_HIMALAYAS_QUERY_TTL_MS})
 */
@Injectable()
export class HimalayasProvider implements JobProvider {
  readonly source = HIMALAYAS_SOURCE;
  readonly attributionName = HIMALAYAS_ATTRIBUTION_NAME;
  readonly syndicationAllowed = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs: number;
  readonly paging = HIMALAYAS_PAGING;

  private readonly logger = new LoggerService(HimalayasProvider.name);
  private readonly http: ProviderHttpClient;
  /** Hosts a job page URL may have: himalayas.app and the API host. */
  private readonly jobPageHosts: string[];
  /** Unknown country names already logged. */
  private readonly loggedUnknownCountries = new Set<string>();

  constructor() {
    const ttl = readNonNegativeInt(
      process.env.HIMALAYAS_QUERY_TTL_MS,
      DEFAULT_HIMALAYAS_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_HIMALAYAS_QUERY_TTL_MS;

    const baseURL =
      process.env.HIMALAYAS_API_BASE_URL?.trim() || DEFAULT_BASE_URL;
    this.jobPageHosts = [HIMALAYAS_HOST, hostOf(baseURL)].filter(
      (host): host is string => !!host,
    );
    this.http = new ProviderHttpClient({
      source: HIMALAYAS_SOURCE,
      label: 'Himalayas API',
      baseURL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.HIMALAYAS_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    });
  }

  /**
   * Search remote jobs via the Himalayas API.
   *
   * @param query - Query text; `filters.country` (ISO code) narrows it to
   *   jobs open to candidates in that country, worldwide ones included
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings (volunteer roles skipped)
   * @throws JobProviderError when the API fails after the retry, the
   *   request queue refuses the call, or the response has an unexpected
   *   shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page of {@link search} (`page` 1-based; the first request sends no
   * `page`). `hasMore` reads the raw `totalCount`, before volunteer roles
   * are skipped; without one, a full page means more may follow.
   * `newestPostedAt` is the newest raw `pubDate`.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    const params: Record<string, string> = { q: query.query };
    const country = query.filters?.country;
    if (isCountryCode(country)) {
      params.country = country;
    }
    if (page > 1) {
      params.page = String(page);
    }
    const response = await this.http.get<HimalayasSearchResponse>(
      SEARCH_PATH,
      params,
      callOptions,
    );
    const listings = this.transformResponse(response);
    const total = response.totalCount;
    const hasMore =
      typeof total === 'number' && Number.isFinite(total)
        ? page * HIMALAYAS_PAGING.pageSize < total
        : (response.jobs as unknown[]).length >= HIMALAYAS_PAGING.pageSize;
    const newestPostedAt = newestDate(
      (response.jobs as unknown[]).map((job) =>
        job && typeof job === 'object'
          ? fromUnixSeconds((job as HimalayasJob).pubDate)
          : undefined,
      ),
    );
    return newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
  }

  /** Himalayas has no single-job endpoint: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The response's jobs as listings, skipping volunteer roles and jobs
   * without a job page URL.
   *
   * @throws JobProviderError (`invalid_response`) when `jobs` is not an array
   */
  private transformResponse(response: HimalayasSearchResponse): JobListing[] {
    const jobs = response?.jobs;
    if (!Array.isArray(jobs)) {
      this.logger.warn('Himalayas API returned unexpected response structure');
      throw new JobProviderError(
        HIMALAYAS_SOURCE,
        'invalid_response',
        'Himalayas API returned unexpected response structure',
      );
    }

    const listings: JobListing[] = [];
    for (const job of jobs as unknown[]) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.normalizeJob(job as HimalayasJob);
      if (listing) {
        listings.push(listing);
      }
    }
    return listings;
  }

  /**
   * One job as a listing, or null for a volunteer role or a job whose page
   * URL is missing or not a job page (no stable id, nothing to link to).
   */
  private normalizeJob(job: HimalayasJob): JobListing | null {
    const employmentType = normalizeLabel(job.employmentType);
    if (employmentType === VOLUNTEER) {
      return null;
    }

    const url = httpUrlOrEmpty(job.guid) || httpUrlOrEmpty(job.applicationLink);
    const id = url ? himalayasJobId(url, this.jobPageHosts) : null;
    if (!id) {
      this.logger.debug(
        `Himalayas job without a job page URL skipped: ${String(job.guid)}`,
      );
      return null;
    }

    const restrictionNames = stringArray(job.locationRestrictions);
    const restrictions = this.countryCodes(restrictionNames);
    const remoteScope: RemoteScope =
      restrictions.length > 0
        ? 'restricted'
        : restrictionNames.length > 0
          ? 'unknown'
          : 'worldwide';
    const salary = annualizeSalary(
      job.minSalary,
      job.maxSalary,
      job.salaryPeriod,
      SALARY_PERIOD_TO_ANNUAL,
    );

    const listing: JobListing = {
      id,
      title: stringOr(job.title, '').trim() || 'Untitled Position',
      company: stringOr(job.companyName, '').trim() || 'Unknown Company',
      description: capDescription(
        htmlToText(stringOr(job.description, '')) ||
          stringOr(job.excerpt, '').trim() ||
          'No description available.',
      ),
      url,
      location: locationText(remoteScope, restrictions),
      isRemote: true,
      employmentType: firstKnownLabel(job.employmentType, EMPLOYMENT_TYPES),
      salaryMin: salary.min,
      salaryMax: salary.max,
      salaryPeriod: salary.period,
      salaryCurrency: stringOr(job.currency, '').trim() || undefined,
      postedDate: fromUnixSeconds(job.pubDate) ?? new Date(Number.NaN),
      expiresAt: fromUnixSeconds(job.expiryDate),
      locationRestrictions: restrictions,
      timezoneRestrictions: numberArray(job.timezoneRestrictions),
      remoteScope,
      seniority: mostJuniorSeniority(job.seniority),
      source: HIMALAYAS_SOURCE,
    };
    return listing;
  }

  /**
   * ISO codes of country names, in input order without repeats. Unknown
   * names are dropped and logged once each (debug).
   */
  private countryCodes(names: string[]): string[] {
    const codes = new Set<string>();
    for (const name of names) {
      const code = countryCodeFromName(name);
      if (code) {
        codes.add(code);
      } else if (
        !this.loggedUnknownCountries.has(name) &&
        this.loggedUnknownCountries.size < MAX_LOGGED_UNKNOWN_COUNTRIES
      ) {
        this.loggedUnknownCountries.add(name);
        this.logger.debug(`Unknown Himalayas country name dropped: "${name}"`);
      }
    }
    return [...codes];
  }
}

/**
 * The location line of a remote job open to candidates in `codes`:
 * "Remote, worldwide" for none; "Remote: Argentina, Brazil, Chile" for up
 * to three; "Remote: Argentina, Brazil +33" for more (English names,
 * alphabetical).
 */
export function himalayasLocationText(codes: string[]): string {
  return codes.length === 0
    ? remoteLocationText('worldwide', [])
    : remoteLocationText('restricted', codes);
}

/** {@link himalayasLocationText}, or "Remote" when no listed country is known. */
function locationText(scope: RemoteScope, codes: string[]): string {
  return scope === 'unknown' ? 'Remote' : himalayasLocationText(codes);
}

/**
 * The most junior known level among Himalayas `seniority` labels; undefined
 * when none is known (the title classifier decides at upsert).
 */
export function mostJuniorSeniority(labels: unknown): Seniority | undefined {
  return mostJuniorLevel(stringArray(labels), SENIORITY_LEVELS);
}

/** A Unix timestamp in seconds as a Date; undefined when not one. */
function fromUnixSeconds(value: unknown): Date | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Date(value * 1000)
    : undefined;
}
