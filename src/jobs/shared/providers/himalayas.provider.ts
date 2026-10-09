import axios, { AxiosInstance } from 'axios';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderSearchFilter,
} from '../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../types/job.types';
import { SENIORITIES, Seniority } from '../../types/job-search.types';
import {
  countryCodeFromName,
  countryName,
  isCountryCode,
} from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import { htmlToText } from './html-text.util';
import { RequestSpacer, retryAfterMs } from './request-spacer';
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
export const HIMALAYAS_MAX_DESCRIPTION_LENGTH = 12000;

/**
 * Query-log freshness when `HIMALAYAS_QUERY_TTL_MS` is unset or invalid.
 * Himalayas refreshes its data every 24 hours, so polling more often buys
 * nothing.
 */
export const DEFAULT_HIMALAYAS_QUERY_TTL_MS = 6 * 60 * 60 * 1000;

const DEFAULT_BASE_URL = 'https://himalayas.app';
const SEARCH_PATH = '/jobs/api/search';

/** One retry, one second after the failed attempt. */
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 1000;
// Per-attempt HTTP timeout.
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Default minimum gap between request starts. Himalayas publishes no rate
 * limit but answers 429 past it, so a search's queries are spaced out, and
 * a 429 pauses every request for its `Retry-After` (default 60 s). Override
 * the gap with `HIMALAYAS_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

const USER_AGENT = 'Curri-JobSearch/1.0 (server-side job search for Curri)';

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

/** Location restriction lists shown in full up to this many countries. */
const MAX_NAMED_COUNTRIES = 3;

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
 * one, the ISO `country` the candidate can work from; only the first page
 * (20 jobs) is read. Every job is remote, so `filters.remote` is not a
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

  private readonly logger = new LoggerService(HimalayasProvider.name);
  private readonly httpClient: AxiosInstance;
  private readonly spacer: RequestSpacer;
  /** Hosts a job page URL may have: himalayas.app and the API host. */
  private readonly jobPageHosts: string[];
  /** Unknown country names already logged. */
  private readonly loggedUnknownCountries = new Set<string>();

  constructor() {
    this.spacer = new RequestSpacer(
      HIMALAYAS_SOURCE,
      readNonNegativeInt(
        process.env.HIMALAYAS_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    );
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
    this.httpClient = axios.create({
      baseURL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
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
    const params: Record<string, string> = { q: query.query };
    const country = query.filters?.country;
    if (isCountryCode(country)) {
      params.country = country;
    }
    const response = await this.requestWithRetry(params, options);
    return this.transformResponse(response);
  }

  /** Himalayas has no single-job endpoint: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * GET the search endpoint, retrying once after a network error, a timeout
   * or a 5xx. A 429 or any other 4xx fails fast (a 429 also pauses the
   * request queue). Every attempt waits for its turn in the shared
   * {@link RequestSpacer}, which refuses it when it could not start before
   * `deadline`. Once `signal` is aborted the request is cancelled and no
   * further attempt is made.
   */
  private async requestWithRetry(
    params: Record<string, string>,
    { signal, deadline }: ProviderCallOptions,
  ): Promise<HimalayasSearchResponse> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await this.spacer.acquire({ signal, deadline });
      if (signal?.aborted) {
        break;
      }
      try {
        const { data } = await this.httpClient.get<HimalayasSearchResponse>(
          SEARCH_PATH,
          { params, signal },
        );
        return data;
      } catch (error) {
        lastError = error;
        if (
          signal?.aborted ||
          attempt === MAX_RETRIES ||
          !this.isRetryable(error)
        ) {
          break;
        }
        this.logger.warn(
          `Himalayas API request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}: ${this.describeFailure(error)}), retrying in ${RETRY_DELAY_MS}ms...`,
        );
        await this.delay(RETRY_DELAY_MS, signal);
        if (signal?.aborted) {
          break;
        }
      }
    }

    if (signal?.aborted) {
      throw new JobProviderError(
        HIMALAYAS_SOURCE,
        'timeout',
        'Himalayas API request was aborted',
        { cause: lastError },
      );
    }
    throw this.toProviderError(lastError);
  }

  /** Network errors, timeouts and 5xx are retried; 4xx (429 too) are not. */
  private isRetryable(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return false;
    }
    const status = error.response?.status;
    return status === undefined || status >= 500;
  }

  /** Why one attempt failed, short enough for the retry log line. */
  private describeFailure(error: unknown): string {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      if (status !== undefined) {
        return `HTTP ${status}`;
      }
      if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
        return `no response within ${REQUEST_TIMEOUT_MS}ms`;
      }
      return error.code ?? error.message;
    }
    return error instanceof Error ? error.message : 'unknown error';
  }

  /** Classify a request failure as a {@link JobProviderError} and log it. */
  private toProviderError(error: unknown): JobProviderError {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;

      if (status === 429) {
        const pauseMs = retryAfterMs(error.response?.headers?.['retry-after']);
        this.spacer.pauseUntil(Date.now() + pauseMs);
        this.logger.warn(
          `Himalayas API rate limit exceeded (HTTP 429); requests paused for ${pauseMs}ms`,
        );
        return new JobProviderError(
          HIMALAYAS_SOURCE,
          'rate_limited',
          'Himalayas API rate limit exceeded (HTTP 429)',
          { status, cause: error },
        );
      }

      if (
        status === undefined &&
        (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
      ) {
        this.logger.warn(`Himalayas API request timed out: ${error.message}`);
        return new JobProviderError(
          HIMALAYAS_SOURCE,
          'timeout',
          'Himalayas API request timed out',
          { cause: error },
        );
      }

      const message = `Himalayas API error: HTTP ${status ?? 'unknown'}: ${error.message}`;
      this.logger.warn(message);
      return new JobProviderError(HIMALAYAS_SOURCE, 'http', message, {
        status,
        cause: error,
      });
    }

    const reason = error instanceof Error ? error.message : 'unknown error';
    const message = `Himalayas API error: ${reason}`;
    this.logger.warn(message);
    return new JobProviderError(HIMALAYAS_SOURCE, 'http', message, {
      cause: error,
    });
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
    const multiplier =
      SALARY_PERIOD_TO_ANNUAL[normalizeLabel(job.salaryPeriod)];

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
      employmentType: EMPLOYMENT_TYPES[employmentType],
      salaryMin: annualize(job.minSalary, multiplier),
      salaryMax: annualize(job.maxSalary, multiplier),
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

  /**
   * Promise-based delay for request spacing and retry backoff. Resolves
   * early, and clears its timer, when `signal` is aborted.
   */
  private delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const done = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
    });
  }
}

/**
 * The location line of a remote job open to candidates in `codes`:
 * "Remote, worldwide" for none; "Remote: Argentina, Brazil, Chile" for up
 * to three; "Remote: Argentina, Brazil +33" for more (English names,
 * alphabetical).
 */
export function himalayasLocationText(codes: string[]): string {
  if (codes.length === 0) {
    return 'Remote, worldwide';
  }
  const names = codes.map(countryName).sort((a, b) => a.localeCompare(b, 'en'));
  if (names.length <= MAX_NAMED_COUNTRIES) {
    return `Remote: ${names.join(', ')}`;
  }
  return `Remote: ${names.slice(0, 2).join(', ')} +${names.length - 2}`;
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
  const ranks = stringArray(labels)
    .map((label) => SENIORITY_LEVELS[normalizeLabel(label)])
    .filter((level): level is Seniority => level !== undefined)
    .map((level) => SENIORITIES.indexOf(level));
  return ranks.length > 0 ? SENIORITIES[Math.min(...ranks)] : undefined;
}

/** A label lowercased with everything but letters removed ("Full Time" = "fulltime"). */
function normalizeLabel(value: unknown): string {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/[^a-z]/g, '')
    : '';
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === 'string' && item.trim() !== '',
      )
    : [];
}

function numberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is number =>
          typeof item === 'number' && Number.isFinite(item),
      )
    : [];
}

/**
 * An amount times the period multiplier, rounded; undefined when it is not
 * a finite number or the period is unknown (an amount of unknown period
 * cannot be compared with annual salaries).
 */
function annualize(
  amount: unknown,
  multiplier: number | undefined,
): number | undefined {
  if (
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    multiplier === undefined
  ) {
    return undefined;
  }
  return Math.round(amount * multiplier);
}

/** The lowercase hostname of a URL, or undefined when it is not one. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/** A Unix timestamp in seconds as a Date; undefined when not one. */
function fromUnixSeconds(value: unknown): Date | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? new Date(value * 1000)
    : undefined;
}

/**
 * Cap the description at {@link HIMALAYAS_MAX_DESCRIPTION_LENGTH}
 * characters, including the trailing ellipsis when it is cut.
 */
function capDescription(description: string): string {
  if (description.length <= HIMALAYAS_MAX_DESCRIPTION_LENGTH) {
    return description;
  }
  return (
    description.substring(0, HIMALAYAS_MAX_DESCRIPTION_LENGTH - 1).trimEnd() +
    '…'
  );
}

/** A non-negative integer from the environment, else `fallback`. */
function readNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}
