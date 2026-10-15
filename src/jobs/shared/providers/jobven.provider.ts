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
import { JobListing, SearchQuery } from '../../types/job.types';
import { Seniority } from '../../types/job-search.types';
import { countryName, isCountryCode } from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import {
  SALARY_PERIOD_MULTIPLIERS,
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  newestDate,
  remoteLocationText,
  stringOr,
} from '../postings/listing-normalizers';
import {
  FailedResponse,
  FailureVerdict,
  ProviderHttpClient,
  readNonNegativeInt,
  refusalReason,
} from './http/provider-http-client';
import { ProviderAllowance } from './provider-allowance';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * Top level of `GET /v1/public/jobs`.
 *
 * @see https://jobven.com/docs/reference/jobs
 */
interface JobvenSearchResponse {
  data?: unknown;
  meta?: unknown;
}

/** One job of a search response; every field is read defensively. */
interface JobvenJob {
  id?: unknown;
  title?: unknown;
  descriptionPlain?: unknown;
  companies?: unknown;
  locations?: unknown;
  remoteType?: unknown;
  salary?: unknown;
  experienceLevel?: unknown;
  employmentType?: unknown;
  postedAt?: unknown;
  expiresAt?: unknown;
  applyUrl?: unknown;
}

/** One entry of a job's `locations`. */
interface JobvenLocation {
  addressLocality?: unknown;
  addressRegion?: unknown;
  addressCountry?: unknown;
}

/** A job's `salary`. */
interface JobvenSalary {
  min?: unknown;
  max?: unknown;
  currency?: unknown;
  period?: unknown;
}

/** Source id of every listing this provider returns. */
export const JOBVEN_SOURCE = 'jobven';

/** Name in messages and logs. */
export const JOBVEN_LABEL = 'Jobven';

/**
 * Paging of a search: 25 jobs a page (the free plan's page; `limit` asks
 * for 100, which Jobven clamps to the plan's maximum, so a paid plan
 * returns up to 100 with no code change), at most 3 pages
 * (`JOBS_MAX_PAGES_PER_QUERY` caps it lower by default). Every job
 * returned counts against the monthly allowance.
 */
export const JOBVEN_PAGING: ProviderPaging = { pageSize: 25, maxPages: 3 };

/**
 * Query-log freshness when `JOBVEN_QUERY_TTL_MS` is unset or invalid:
 * every job returned spends the monthly allowance, so a query is fetched
 * once a day.
 */
export const DEFAULT_JOBVEN_QUERY_TTL_MS = 24 * 60 * 60 * 1000;

/** How long the cursor of a next page is kept for {@link JobvenProvider.searchPage}. */
export const JOBVEN_CURSOR_TTL_MS = 30 * 60 * 1000;

/**
 * Oldest posting searched, in days, when `JOBS_MAX_POSTING_AGE_DAYS` is
 * unset or invalid: the search service's own default, past which it drops
 * a listing anyway.
 */
const DEFAULT_MAX_POSTING_AGE_DAYS = 30;

const BASE_URL = 'https://api.jobven.com';
const SEARCH_PATH = '/v1/public/jobs';

/**
 * Jobs asked for per request. Jobven clamps it to the plan's maximum (25
 * free, 50 Starter, 100 Growth and above).
 */
const REQUEST_LIMIT = 100;

/**
 * Default minimum gap between request starts (the free plan allows 3
 * requests a second). Override with `JOBVEN_MIN_INTERVAL_MS` (0 disables
 * spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 350;

/** Most cursors kept; the oldest is dropped first. */
const MAX_CURSORS = 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The 429 body of a used-up monthly allowance: "Monthly job limit exceeded". */
const MONTHLY_LIMIT = /monthly job limit/i;

/** Employment types by normalized `employmentType`; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  seasonal: 'CONTRACTOR',
  internship: 'INTERN',
};

/** Seniority by `experienceLevel`. */
const SENIORITY_LEVELS: Record<string, Seniority> = {
  entry: 'entry',
  mid: 'mid',
  senior: 'senior',
  lead: 'lead',
  executive: 'director',
};

/**
 * Multipliers that turn a `salary.period` into a year: the periods seen
 * live (`annual`, `monthly`) and the documented ones (`year`, `month`,
 * `week`, `day`, `hour`, `bi-weekly`). A bi-weekly salary has no period
 * of its own in the app, so it is kept per year.
 */
const SALARY_PERIODS: Record<string, number> = {
  annual: SALARY_PERIOD_MULTIPLIERS.year,
  year: SALARY_PERIOD_MULTIPLIERS.year,
  monthly: SALARY_PERIOD_MULTIPLIERS.month,
  month: SALARY_PERIOD_MULTIPLIERS.month,
  biweekly: 26,
  weekly: SALARY_PERIOD_MULTIPLIERS.week,
  week: SALARY_PERIOD_MULTIPLIERS.week,
  daily: SALARY_PERIOD_MULTIPLIERS.day,
  day: SALARY_PERIOD_MULTIPLIERS.day,
  hourly: SALARY_PERIOD_MULTIPLIERS.hour,
  hour: SALARY_PERIOD_MULTIPLIERS.hour,
};

/**
 * The query text as sent in `q`: lowercase, without double quotes, and
 * without a leading `-` on any word. Jobven reads `"..."` as a phrase, a
 * leading `-` as an exclusion and `OR` as an operator; case is ignored,
 * so lowercase keeps a typed "OR" a plain word. Words stay ANDed.
 */
export function jobvenQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/"/g, '')
    .split(/\s+/)
    .map((word) => word.replace(/^-+/, ''))
    .filter((word) => word !== '')
    .join(' ');
}

/**
 * The verdict on a failed Jobven search. A 429 whose body says the
 * monthly allowance is used up (`error: "Quota Exceeded"`, or "Monthly job
 * limit exceeded") is `quota_exhausted` until its `resetAt` (Unix
 * seconds) when given; any other 429 is `throttled` for its `retryAfter`
 * (seconds), else for the `Retry-After` header.
 */
export function jobvenVerdict({
  status,
  data,
}: FailedResponse): FailureVerdict | undefined {
  if (status !== 429) {
    return undefined;
  }
  const body = (data && typeof data === 'object' ? data : {}) as {
    error?: unknown;
    message?: unknown;
    resetAt?: unknown;
    retryAfter?: unknown;
  };
  const message = stringOr(body.message, '');
  if (body.error === 'Quota Exceeded' || MONTHLY_LIMIT.test(message)) {
    const said = refusalReason(message);
    const verdict: FailureVerdict = {
      kind: 'quota_exhausted',
      reason: said
        ? `monthly job allowance used up: ${said}`
        : 'monthly job allowance used up',
    };
    const resetAt = positiveNumber(body.resetAt);
    return resetAt === undefined
      ? verdict
      : { ...verdict, until: resetAt * 1000 };
  }
  const retryAfter = positiveNumber(body.retryAfter);
  return retryAfter === undefined
    ? { kind: 'throttled' }
    : { kind: 'throttled', waitMs: retryAfter * 1000 };
}

/**
 * Jobven job search (`JOBVEN_API_KEY`, metered: every job returned counts
 * against a monthly allowance, so it is not on the public board).
 *
 * `search` calls `GET /v1/public/jobs` with `q` = the query text
 * ({@link jobvenQuery}; Jobven matches it against titles, every word in
 * any order), `postedAfter` = now minus `JOBS_MAX_POSTING_AGE_DAYS` (Unix
 * seconds, so no allowance is spent on jobs the search service drops),
 * `descriptionFormat=plain` and `limit` 100 (clamped by Jobven to the
 * plan's page, see {@link JOBVEN_PAGING}); with a Location, `country` =
 * its code; with the remote filter, `remoteType[]=remote`. A query with no
 * word left after cleaning is not searched ({@link canSearch}).
 * {@link searchPage} reads later pages with the `meta.nextCursor` the page
 * before returned, kept in memory {@link JOBVEN_CURSOR_TTL_MS} long by
 * query, filters and page, with that page's `postedAfter` (Jobven asks for
 * the same filters on every page); without one it answers an empty page
 * and sends nothing. `getJob` always returns null: a lookup by id would
 * spend the allowance.
 *
 * Jobs carry the full plain-text description, the employer's own apply
 * link, `locations[]` (city, region and country code, `XX` when unknown),
 * an overall `remoteType`, a salary with its period, an employment type,
 * an experience level and the posting time. A job is remote only when its
 * `remoteType` is `remote`: `hybrid` (some office days) and `flexible`
 * (the employee chooses, or Jobven could not tell) are read as on-site, as
 * Workable and Ashby read hybrid jobs, and a hybrid one's location line
 * starts with "Hybrid: ". A remote job is restricted to the countries of
 * its locations; with none (only `XX`) its reach is unknown, never
 * worldwide. An on-site job is in the one country all its locations
 * share, else in none. The location line is the first location's city,
 * region and country, plus "+N" for the others.
 *
 * Its terms forbid redistributing the raw data, hence
 * `syndicationAllowed: false`; they ask for no attribution.
 *
 * Allowance: there is no limit of our own; a 429 "Monthly job limit
 * exceeded" pauses the source through its {@link ProviderAllowance} until
 * the `resetAt` it gives, else for the recheck wait (`canSearch` is false
 * meanwhile, logged once, never shown to the user). Empty answers cost
 * nothing. Any other 429 (the per-second limit) is waited out for its
 * `retryAfter` and retried (see {@link jobvenVerdict}). Other failures are
 * thrown as {@link JobProviderError}: 401 and 403 are `not_configured`,
 * with the reason Jobven gives logged once; others `http`. The key travels
 * as the `X-API-Key` header (so errors keep no cause) and is blanked out
 * of every message and log line.
 *
 * @remarks
 * Environment variables:
 * - `JOBVEN_API_KEY`: the API key (required)
 * - `JOBVEN_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `JOBVEN_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_JOBVEN_QUERY_TTL_MS})
 * - `JOBS_MAX_POSTING_AGE_DAYS`: oldest posting searched, in days
 *   (default {@link DEFAULT_MAX_POSTING_AGE_DAYS}), shared with the search
 *   service
 * - `JOBS_PROVIDER_QUOTA_RECHECK_MS`: pause when the allowance is used up
 *   and no reset time is given (see {@link ProviderAllowance})
 */
@Injectable()
export class JobvenProvider implements JobProvider {
  readonly source = JOBVEN_SOURCE;
  readonly syndicationAllowed = false;
  /** Every job returned spends the monthly allowance: dashboard runs only. */
  readonly publicBoard = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs: number;
  readonly paging = JOBVEN_PAGING;

  private readonly logger = new LoggerService(JobvenProvider.name);
  private readonly apiKey: string;
  private readonly maxAgeDays: number;
  private readonly allowance: ProviderAllowance;
  private readonly http: ProviderHttpClient;
  /**
   * Next-page cursors by {@link cursorKey}, oldest first, each with the
   * `postedAfter` of the search it continues.
   */
  private readonly cursors = new Map<
    string,
    { cursor: string; postedAfter: string; expiresAt: number }
  >();

  constructor() {
    this.apiKey = process.env.JOBVEN_API_KEY?.trim() ?? '';
    const days = Number(process.env.JOBS_MAX_POSTING_AGE_DAYS);
    this.maxAgeDays =
      Number.isFinite(days) && days > 0 ? days : DEFAULT_MAX_POSTING_AGE_DAYS;
    const ttl = readNonNegativeInt(
      process.env.JOBVEN_QUERY_TTL_MS,
      DEFAULT_JOBVEN_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_JOBVEN_QUERY_TTL_MS;

    this.allowance = new ProviderAllowance(
      JOBVEN_SOURCE,
      JOBVEN_LABEL,
      this.logger,
    );
    this.http = new ProviderHttpClient({
      source: JOBVEN_SOURCE,
      label: JOBVEN_LABEL,
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.JOBVEN_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      requestHeaders: () => ({ 'X-API-Key': this.apiKey }),
      // A response body could echo the key.
      secretValues: () => [this.apiKey],
      // A bad key (401) or a key without the permission (403).
      refusalStatuses: [401, 403],
      logRefusalsOnce: true,
      allowance: this.allowance,
      classifyFailure: jobvenVerdict,
    });
  }

  /**
   * Search jobs on Jobven.
   *
   * @param query - Query text; `filters.country` (ISO code) keeps jobs
   *   with a location in that country, `filters.remote` remote ones
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings (empty when nothing matched)
   * @throws JobProviderError when the key is missing (`not_configured`),
   *   the allowance is used up (`quota_exhausted`), the API refuses the
   *   key (`not_configured`) or fails after the retry, or the response has
   *   an unexpected shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page of {@link search} (`page` 1 to 3). A later page needs the
   * cursor the previous page of the same query and filters returned less
   * than {@link JOBVEN_CURSOR_TTL_MS} ago; without one it is empty and
   * nothing is sent. `hasMore` is `meta.hasMore` with a next cursor;
   * `newestPostedAt` is the newest raw `postedAt`.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    this.assertConfigured();
    if (page > JOBVEN_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }
    const text = jobvenQuery(query.query);
    if (!text) {
      this.logger.debug(`${JOBVEN_LABEL}: no word to search: not searched`);
      return { listings: [], hasMore: false };
    }

    const requested = query.filters?.country;
    const country = isCountryCode(requested) ? requested : undefined;
    const remote = query.filters?.remote === true;
    const params: Record<string, string> = {
      q: text,
      descriptionFormat: 'plain',
      limit: String(REQUEST_LIMIT),
    };
    if (country) {
      params.country = country;
    }
    if (remote) {
      params['remoteType[]'] = 'remote';
    }
    if (page > 1) {
      const kept = this.cursor(cursorKey(text, country, remote, page));
      if (!kept) {
        this.logger.debug(
          `${JOBVEN_LABEL}: no cursor for page ${page} of "${text}": not searched`,
        );
        return { listings: [], hasMore: false };
      }
      params.cursor = kept.cursor;
      params.postedAfter = kept.postedAfter;
    } else {
      params.postedAfter = String(
        Math.floor((Date.now() - this.maxAgeDays * DAY_MS) / 1000),
      );
    }

    const response = await this.http.get<JobvenSearchResponse>(
      SEARCH_PATH,
      params,
      callOptions,
    );
    const jobs = response?.data;
    if (!Array.isArray(jobs)) {
      this.logger.warn(
        `${JOBVEN_LABEL} returned unexpected response structure`,
      );
      throw new JobProviderError(
        JOBVEN_SOURCE,
        'invalid_response',
        `${JOBVEN_LABEL} returned unexpected response structure`,
      );
    }
    if (jobs.length === 0) {
      this.logger.log(
        `${JOBVEN_LABEL}: no results for "${text}" ${country ? `in ${country}` : 'without a Location'} (page ${page})`,
      );
      return { listings: [], hasMore: false };
    }

    const listings = this.transformJobs(jobs as unknown[]);
    if (listings.length === 0) {
      // A changed job shape, not "nothing matched": fail, so it is not query-logged.
      const reason = `none of the ${jobs.length} jobs of the page could be read`;
      this.logger.warn(`${JOBVEN_LABEL}: ${reason}`);
      throw new JobProviderError(
        JOBVEN_SOURCE,
        'invalid_response',
        `${JOBVEN_LABEL}: ${reason}`,
      );
    }
    const next = nextCursor(response.meta);
    if (next && page < JOBVEN_PAGING.maxPages) {
      this.keepCursor(
        cursorKey(text, country, remote, page + 1),
        next,
        params.postedAfter,
      );
    }
    const hasMore = next !== undefined;
    const newestPostedAt = newestDate(
      (jobs as unknown[]).map((job) =>
        job && typeof job === 'object'
          ? unixDate((job as JobvenJob).postedAt)
          : undefined,
      ),
    );
    return newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
  }

  /**
   * Whether a search may be sent: false while the allowance is used up,
   * and for a query with no word left after cleaning ({@link jobvenQuery}).
   */
  canSearch(query?: SearchQuery): boolean {
    if (query && jobvenQuery(query.query) === '') {
      return false;
    }
    return this.allowance.isOpen();
  }

  /** A lookup by id would spend the allowance: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn('JOBVEN_API_KEY is not set: Jobven calls are disabled');
      throw new JobProviderError(
        JOBVEN_SOURCE,
        'not_configured',
        'JOBVEN_API_KEY is not set',
      );
    }
  }

  /** The cursor and `postedAfter` of `key` while fresh; an expired one is dropped. */
  private cursor(
    key: string,
  ): { cursor: string; postedAfter: string } | undefined {
    const entry = this.cursors.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      this.cursors.delete(key);
      return undefined;
    }
    return entry;
  }

  /**
   * Keeps `cursor` under `key` for {@link JOBVEN_CURSOR_TTL_MS}, dropping
   * expired cursors, and the oldest past {@link MAX_CURSORS}.
   */
  private keepCursor(key: string, cursor: string, postedAfter: string): void {
    const now = Date.now();
    this.cursors.delete(key);
    for (const [oldKey, entry] of this.cursors) {
      if (entry.expiresAt > now && this.cursors.size < MAX_CURSORS) {
        break;
      }
      this.cursors.delete(oldKey);
    }
    this.cursors.set(key, {
      cursor,
      postedAfter,
      expiresAt: now + JOBVEN_CURSOR_TTL_MS,
    });
  }

  /** The jobs as listings, without repeated ids. */
  private transformJobs(jobs: unknown[]): JobListing[] {
    const listings: JobListing[] = [];
    const ids = new Set<string>();
    for (const job of jobs) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.normalizeJob(job as JobvenJob);
      if (listing && !ids.has(listing.id)) {
        ids.add(listing.id);
        listings.push(listing);
      }
    }
    return listings;
  }

  /** One job as a listing, or null without an id, a title or a usable apply link. */
  private normalizeJob(job: JobvenJob): JobListing | null {
    const id = stringOr(job.id, '').trim();
    const title = stringOr(job.title, '').trim();
    const url = httpUrlOrEmpty(job.applyUrl);
    if (!id || !title || !url) {
      this.logger.debug(
        `${JOBVEN_LABEL} job without an id, a title or an apply link skipped`,
      );
      return null;
    }

    const locations: JobvenLocation[] = Array.isArray(job.locations)
      ? (job.locations as unknown[]).filter(
          (location): location is JobvenLocation =>
            !!location && typeof location === 'object',
        )
      : [];
    const codes = [
      ...new Set(
        locations
          .map((location) =>
            stringOr(location.addressCountry, '').trim().toUpperCase(),
          )
          .filter(isCountryCode),
      ),
    ].sort();
    const remoteType = stringOr(job.remoteType, '').trim().toLowerCase();
    const salary = jobSalary(job.salary);
    const description = stringOr(job.descriptionPlain, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const listing: JobListing = {
      id,
      title,
      company: companyName(job.companies) || 'Unknown Company',
      description: capDescription(description || 'No description available.'),
      url,
      location: '',
      isRemote: remoteType === 'remote',
      employmentType: firstKnownLabel(job.employmentType, EMPLOYMENT_TYPES),
      ...salary,
      postedDate: unixDate(job.postedAt) ?? new Date(Number.NaN),
      seniority: firstKnownLabel(job.experienceLevel, SENIORITY_LEVELS),
      source: JOBVEN_SOURCE,
    };
    const expiresAt = unixDate(job.expiresAt);
    if (expiresAt) {
      listing.expiresAt = expiresAt;
    }
    if (listing.isRemote) {
      const scope = codes.length > 0 ? 'restricted' : 'unknown';
      listing.remoteScope = scope;
      listing.locationRestrictions = codes;
      listing.location = remoteLocationText(scope, codes);
      return listing;
    }
    const place = placeText(locations);
    listing.location =
      remoteType === 'hybrid' && place ? `Hybrid: ${place}` : place;
    if (codes.length === 1) {
      listing.country = codes[0];
    }
    return listing;
  }
}

/** The key of a page's cursor: query text, Location, remote filter and page. */
function cursorKey(
  text: string,
  country: string | undefined,
  remote: boolean,
  page: number,
): string {
  return JSON.stringify([text, country ?? '', remote, page]);
}

/** `meta.nextCursor` of a response while `meta.hasMore` is true; else undefined. */
function nextCursor(meta: unknown): string | undefined {
  const { hasMore, nextCursor: cursor } = (
    meta && typeof meta === 'object' ? meta : {}
  ) as { hasMore?: unknown; nextCursor?: unknown };
  return hasMore === true && typeof cursor === 'string' && cursor.trim() !== ''
    ? cursor
    : undefined;
}

/** `companies[0].name`, trimmed; empty when there is none. */
function companyName(companies: unknown): string {
  const first: unknown = Array.isArray(companies) ? companies[0] : undefined;
  return first && typeof first === 'object'
    ? stringOr((first as { name?: unknown }).name, '').trim()
    : '';
}

/**
 * The location line of an on-site job: the first location's city, region
 * and country name (repeats and `XX` left out), plus "+N" for the other
 * locations; empty when the first location names nothing.
 */
function placeText(locations: readonly JobvenLocation[]): string {
  const [first] = locations;
  if (!first) {
    return '';
  }
  const code = stringOr(first.addressCountry, '').trim().toUpperCase();
  const parts: string[] = [];
  for (const part of [
    stringOr(first.addressLocality, '').trim(),
    stringOr(first.addressRegion, '').trim(),
    isCountryCode(code) ? countryName(code) : '',
  ]) {
    if (
      part &&
      !parts.some((kept) => kept.toLowerCase() === part.toLowerCase())
    ) {
      parts.push(part);
    }
  }
  if (parts.length === 0) {
    return '';
  }
  const others = locations.length - 1;
  return others > 0 ? `${parts.join(', ')} +${others}` : parts.join(', ');
}

/**
 * A job's salary as listing fields: the amounts per year, the period they
 * were posted per and the currency; none when the period is unknown
 * ({@link SALARY_PERIODS}) or there is no amount.
 */
function jobSalary(
  salary: unknown,
): Pick<
  JobListing,
  'salaryMin' | 'salaryMax' | 'salaryPeriod' | 'salaryCurrency'
> {
  const { min, max, currency, period } = (
    salary && typeof salary === 'object' ? salary : {}
  ) as JobvenSalary;
  const annual = annualizeSalary(min, max, period, SALARY_PERIODS);
  if (annual.min === undefined && annual.max === undefined) {
    return {};
  }
  return {
    salaryMin: annual.min,
    salaryMax: annual.max,
    salaryPeriod: annual.period,
    salaryCurrency: stringOr(currency, '').trim().toUpperCase() || undefined,
  };
}

/** Unix seconds as a Date; undefined unless a positive finite number. */
function unixDate(value: unknown): Date | undefined {
  const seconds = positiveNumber(value);
  return seconds === undefined ? undefined : new Date(seconds * 1000);
}

/** A positive finite number; undefined otherwise. */
function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}
