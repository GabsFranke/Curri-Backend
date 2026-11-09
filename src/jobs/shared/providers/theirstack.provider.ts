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
import { isCountryCode } from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import {
  capDescription,
  firstKnownLabel,
  newestDate,
  numericJobId,
  remoteLocationText,
  stringArray,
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
 * Body of `POST /v1/jobs/search`.
 *
 * @see https://theirstack.com/en/docs/api-reference/jobs/search_jobs_v1
 */
interface TheirStackSearchBody {
  job_title_or: string[];
  posted_at_max_age_days: number;
  limit: number;
  page: number;
  job_country_code_or?: string[];
  workplace_types_or?: string[];
}

/** Top level of a search response. */
interface TheirStackSearchResponse {
  metadata?: unknown;
  data?: unknown;
}

/**
 * One job of a search response; every field is read defensively.
 * `hiring_team` (names and profiles of people) is never read.
 */
interface TheirStackJob {
  id?: unknown;
  job_title?: unknown;
  company?: unknown;
  company_object?: unknown;
  description?: unknown;
  final_url?: unknown;
  url?: unknown;
  source_url?: unknown;
  date_posted?: unknown;
  discovered_at?: unknown;
  remote?: unknown;
  hybrid?: unknown;
  long_location?: unknown;
  location?: unknown;
  country_code?: unknown;
  min_annual_salary?: unknown;
  max_annual_salary?: unknown;
  salary_currency?: unknown;
  seniority?: unknown;
  employment_statuses?: unknown;
}

/** Source id of every listing this provider returns. */
export const THEIRSTACK_SOURCE = 'theirstack';

/** Name in messages and logs. */
export const THEIRSTACK_LABEL = 'TheirStack';

/**
 * Paging of a search: 25 jobs a page (`limit` 25, TheirStack's default,
 * which every plan accepts: the free plan allows at most 25 a request), at
 * most 3 pages (`JOBS_MAX_PAGES_PER_QUERY` caps it lower by default). Each
 * job returned costs 1 API credit.
 */
export const THEIRSTACK_PAGING: ProviderPaging = {
  pageSize: 25,
  maxPages: 3,
};

/**
 * Query-log freshness when `THEIRSTACK_QUERY_TTL_MS` is unset or invalid:
 * every job returned costs a credit and nothing is cached upstream, so a
 * query is fetched once a day.
 */
export const DEFAULT_THEIRSTACK_QUERY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Oldest posting searched, in days, when `THEIRSTACK_MAX_AGE_DAYS` is unset
 * or invalid. TheirStack refuses a search without a date filter.
 */
export const DEFAULT_THEIRSTACK_MAX_AGE_DAYS = 30;

/**
 * Longest throttle wait that is waited out and retried: a used-up
 * per-minute window (up to 60 s), when the caller's deadline allows it.
 */
export const THEIRSTACK_MAX_THROTTLE_WAIT_MS = 60_000;

const BASE_URL = 'https://api.theirstack.com';
const SEARCH_PATH = '/v1/jobs/search';

/**
 * Default minimum gap between request starts (the free plan allows 4
 * requests a second). Override with `THEIRSTACK_MIN_INTERVAL_MS` (0
 * disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 300;

/** Employment types by normalized `employment_statuses` value. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  freelance: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  internship: 'INTERN',
};

/** Seniority by normalized `seniority` value. */
const SENIORITY_LEVELS: Record<string, Seniority> = {
  junior: 'entry',
  midlevel: 'mid',
  senior: 'senior',
  staff: 'lead',
  clevel: 'director',
};

/**
 * How long a throttled search should wait, from the response's rate-limit
 * headers: the longest reset (`t`, seconds) among the `RateLimit` windows
 * with nothing remaining (`r=0`), e.g. `"per-minute";r=0;t=26`; else the
 * same read from the `RateLimit-Remaining` and `RateLimit-Reset` lists (in
 * the same window order); undefined when no window is used up. A window
 * at `r=0` waits at least 1 s. The headers carry the account in `pk`:
 * they are read, never logged.
 */
export function theirStackWaitMs(
  headers: Record<string, unknown>,
): number | undefined {
  const windows = headerText(headers['ratelimit'])
    .split(',')
    .map((item) => {
      const fields = new Map<string, string>();
      for (const field of item.split(';').slice(1)) {
        const at = field.indexOf('=');
        if (at > 0) {
          fields.set(
            field.slice(0, at).trim().toLowerCase(),
            field.slice(at + 1).trim(),
          );
        }
      }
      return { remaining: fields.get('r'), reset: fields.get('t') };
    });
  const resets = headerText(headers['ratelimit-reset']).split(',');
  const seconds =
    longestUsedUpReset(windows) ??
    longestUsedUpReset(
      headerText(headers['ratelimit-remaining'])
        .split(',')
        .map((remaining, index) => ({ remaining, reset: resets[index] })),
    );
  return seconds === undefined ? undefined : seconds * 1000;
}

/**
 * The verdict on a failed TheirStack search: 402 is used-up credits
 * (`quota_exhausted`, no refill time known, with the reason the body
 * gives); 429 is `throttled` for {@link theirStackWaitMs}.
 */
export function theirStackVerdict({
  status,
  data,
  headers,
}: FailedResponse): FailureVerdict | undefined {
  if (status === 402) {
    const said = refusalReason(data);
    return {
      kind: 'quota_exhausted',
      reason: said ? `API credits used up: ${said}` : 'API credits used up',
    };
  }
  if (status === 429) {
    const waitMs = theirStackWaitMs(headers);
    return waitMs === undefined
      ? { kind: 'throttled' }
      : { kind: 'throttled', waitMs };
  }
  return undefined;
}

/**
 * Plain text of TheirStack's markdown descriptions: links and images keep
 * their text (`[text](url)` is `text`); the `#`, `*`, `_` and backtick
 * markers of headings, emphasis and code are dropped, and so are the
 * backslashes of escaped characters; `*` and `+` bullets become "- ". Line
 * ends are trimmed and at most one blank line is kept in a row.
 */
export function markdownToText(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/^[ \t]*```.*$/gm, '')
    .replace(/^([ \t]*)#{1,6}[ \t]+/gm, '$1')
    .replace(/^([ \t]*)[*+][ \t]+/gm, '$1- ')
    .replace(/(\*\*|__)(\S(?:[^\n]*?\S)?)\1/g, '$2')
    .replace(/(^|[^\w*\\])\*(\S(?:[^*\n]*?\S)?)\*(?![\w*])/gm, '$1$2')
    .replace(/(^|[^\w\\])_(\S(?:[^_\n]*?\S)?)_(?!\w)/gm, '$1$2')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * TheirStack job search (`THEIRSTACK_API_KEY`, metered: 1 API credit per
 * job returned, so it is not on the public board).
 *
 * `search` calls `POST /v1/jobs/search` with `job_title_or` = [the query
 * text] (titles with every word, in any order), `posted_at_max_age_days`
 * (a date filter is mandatory), `limit` 25 and `page` 0; with a Location,
 * `job_country_code_or` = [its code]; with the remote filter,
 * `workplace_types_or` = ['remote'] (the documented replacement of
 * `remote`). {@link searchPage} reads later pages ({@link THEIRSTACK_PAGING},
 * `page` = the page number minus 1, more while a full page comes back).
 * Results are not cached upstream: the long {@link queryLogTtlMs} keeps
 * repeated searches from paying twice. `getJob` always returns null.
 *
 * Jobs carry a markdown description (as plain text, see
 * {@link markdownToText}), the company's career-page URL when known, a
 * posting day, flags for remote and hybrid work (a remote job's reach is
 * unknown; an on-site or hybrid one is in its `country_code`), annual
 * salaries, a seniority and employment statuses. `hiring_team` (people's
 * names and profiles) is never read.
 *
 * Its terms (§4.3) allow publishing job postings "on publicly indexable
 * pages, including for search engine optimization (SEO) purposes", hence
 * `syndicationAllowed: true`. Its jobs are mostly other boards' postings
 * (Indeed and LinkedIn in a live search), and claims from those sites are
 * ours (§8.4); if Curri stops using TheirStack, the pages built from its
 * data must come down (§4.10). Checked 2026-11-08, `job-apis/`.
 *
 * Credits: there is no limit of our own; running out pauses the source
 * through its {@link ProviderAllowance} (`canSearch` is false meanwhile,
 * logged once, never shown to the user):
 * - a 402 pauses it for the recheck wait;
 * - a 200 with `metadata.truncated_results` above 0 (jobs withheld for
 *   lack of credits) pauses it the same way, returning the jobs it got as
 *   an `incomplete` page (kept, not query-logged), or failing as
 *   `quota_exhausted` when it got none.
 *
 * A 429 waits out a window of up to a minute
 * ({@link THEIRSTACK_MAX_THROTTLE_WAIT_MS}; `RateLimit` headers, see
 * {@link theirStackWaitMs}) when the caller's deadline allows it, and
 * fails as `rate_limited` otherwise; a used-up hourly or daily window
 * pauses the allowance quietly (see `ProviderHttpClient`). Other failures
 * are thrown as {@link JobProviderError}: 401 and 403 are
 * `not_configured`, 400 and 422 `http`. The key travels as
 * `Authorization: Bearer` (a request
 * header, so the HTTP client keeps no cause in errors: the request it
 * would hold carries the key) and is blanked out of every message and log
 * line; the rate-limit headers carry the account's email and are never
 * logged.
 *
 * @remarks
 * Environment variables:
 * - `THEIRSTACK_API_KEY`: the API key (required)
 * - `THEIRSTACK_MAX_AGE_DAYS`: oldest posting searched, in days
 *   (default {@link DEFAULT_THEIRSTACK_MAX_AGE_DAYS}; 0 = today only)
 * - `THEIRSTACK_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `THEIRSTACK_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_THEIRSTACK_QUERY_TTL_MS})
 * - `JOBS_PROVIDER_QUOTA_RECHECK_MS`: pause when the credits run out (see
 *   {@link ProviderAllowance})
 */
@Injectable()
export class TheirStackProvider implements JobProvider {
  readonly source = THEIRSTACK_SOURCE;
  readonly syndicationAllowed = true;
  /** Every job returned costs a credit: dashboard runs only. */
  readonly publicBoard = false;
  readonly metered = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs: number;
  readonly paging = THEIRSTACK_PAGING;

  private readonly logger = new LoggerService(TheirStackProvider.name);
  private readonly apiKey: string;
  private readonly maxAgeDays: number;
  private readonly allowance: ProviderAllowance;
  private readonly http: ProviderHttpClient;

  constructor() {
    this.apiKey = process.env.THEIRSTACK_API_KEY?.trim() ?? '';
    this.maxAgeDays = readNonNegativeInt(
      process.env.THEIRSTACK_MAX_AGE_DAYS,
      DEFAULT_THEIRSTACK_MAX_AGE_DAYS,
    );
    const ttl = readNonNegativeInt(
      process.env.THEIRSTACK_QUERY_TTL_MS,
      DEFAULT_THEIRSTACK_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_THEIRSTACK_QUERY_TTL_MS;

    this.allowance = new ProviderAllowance(
      THEIRSTACK_SOURCE,
      THEIRSTACK_LABEL,
      this.logger,
    );
    this.http = new ProviderHttpClient({
      source: THEIRSTACK_SOURCE,
      label: THEIRSTACK_LABEL,
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.THEIRSTACK_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      requestHeaders: () => ({ Authorization: `Bearer ${this.apiKey}` }),
      // A response body could echo the key.
      secretValues: () => [this.apiKey],
      // The free plan's per-minute window can need about 50 s; the caller's
      // deadline still decides whether it is waited out.
      maxThrottleWaitMs: THEIRSTACK_MAX_THROTTLE_WAIT_MS,
      // A bad or revoked key.
      refusalStatuses: [401, 403],
      logRefusalsOnce: true,
      allowance: this.allowance,
      classifyFailure: theirStackVerdict,
    });
  }

  /**
   * Search jobs on TheirStack.
   *
   * @param query - Query text; `filters.country` (ISO code) keeps jobs
   *   located in that country, `filters.remote` remote ones
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings
   * @throws JobProviderError when the key is missing (`not_configured`),
   *   the credits are used up (`quota_exhausted`), the API refuses the key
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
   * One page of {@link search} (`page` 1 to 3, sent as `page - 1`).
   * `hasMore` is whether a full page came back with no job withheld for
   * lack of credits; `newestPostedAt` is the newest raw posting date; the
   * page is `incomplete` when jobs were withheld.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    this.assertConfigured();
    if (page > THEIRSTACK_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }

    const body: TheirStackSearchBody = {
      job_title_or: [query.query.trim()],
      posted_at_max_age_days: this.maxAgeDays,
      limit: THEIRSTACK_PAGING.pageSize,
      page: page - 1,
    };
    const country = query.filters?.country;
    if (isCountryCode(country)) {
      body.job_country_code_or = [country];
    }
    if (query.filters?.remote === true) {
      body.workplace_types_or = ['remote'];
    }

    const response = await this.http.post<TheirStackSearchResponse>(
      SEARCH_PATH,
      body,
      callOptions,
    );
    const jobs = response?.data;
    if (!Array.isArray(jobs)) {
      this.logger.warn(
        `${THEIRSTACK_LABEL} returned unexpected response structure`,
      );
      throw new JobProviderError(
        THEIRSTACK_SOURCE,
        'invalid_response',
        `${THEIRSTACK_LABEL} returned unexpected response structure`,
      );
    }

    const listings = this.transformJobs(jobs as unknown[]);
    const truncated = truncatedResults(response.metadata);
    if (truncated > 0) {
      if (listings.length === 0) {
        throw this.allowance.exhausted('credits ran out');
      }
      this.allowance.pauseUntil(
        Date.now() + this.allowance.recheckMs,
        'credits ran out',
      );
    }
    if (jobs.length > 0 && listings.length === 0) {
      // A changed job shape, not "nothing matched": fail, so it is not query-logged.
      const reason = `none of the ${jobs.length} jobs of the page could be read`;
      this.logger.warn(`${THEIRSTACK_LABEL}: ${reason}`);
      throw new JobProviderError(
        THEIRSTACK_SOURCE,
        'invalid_response',
        `${THEIRSTACK_LABEL}: ${reason}`,
      );
    }
    const hasMore =
      truncated === 0 && jobs.length >= THEIRSTACK_PAGING.pageSize;
    const newestPostedAt = newestDate(
      (jobs as unknown[]).map((job) =>
        job && typeof job === 'object'
          ? postedDate(job as TheirStackJob)
          : undefined,
      ),
    );
    const answer: ProviderPage = newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
    return truncated > 0 ? { ...answer, incomplete: true } : answer;
  }

  /** Whether a search may be sent: false while the credits are used up. */
  canSearch(): boolean {
    return this.allowance.isOpen();
  }

  /** TheirStack is not asked for single jobs: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn(
        'THEIRSTACK_API_KEY is not set: TheirStack calls are disabled',
      );
      throw new JobProviderError(
        THEIRSTACK_SOURCE,
        'not_configured',
        'THEIRSTACK_API_KEY is not set',
      );
    }
  }

  /** The jobs as listings, without repeated ids. */
  private transformJobs(jobs: unknown[]): JobListing[] {
    const listings: JobListing[] = [];
    const ids = new Set<string>();
    for (const job of jobs) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.normalizeJob(job);
      if (listing && !ids.has(listing.id)) {
        ids.add(listing.id);
        listings.push(listing);
      }
    }
    return listings;
  }

  /** One job as a listing, or null without an id, a title or a usable URL. */
  private normalizeJob(job: TheirStackJob): JobListing | null {
    const id = numericJobId(job.id);
    const title = stringOr(job.job_title, '').trim();
    const url =
      httpUrlOrEmpty(job.final_url) ||
      httpUrlOrEmpty(job.url) ||
      httpUrlOrEmpty(job.source_url);
    if (!id || !title || !url) {
      this.logger.debug(
        `${THEIRSTACK_LABEL} job without an id, a title or a URL skipped`,
      );
      return null;
    }

    const remote = job.remote === true && job.hybrid !== true;
    const place =
      stringOr(job.long_location, '').trim() ||
      stringOr(job.location, '').trim();
    const description = markdownToText(stringOr(job.description, ''));

    const listing: JobListing = {
      id,
      title,
      company: companyName(job) || 'Unknown Company',
      description: capDescription(description || 'No description available.'),
      url,
      location: place || (remote ? remoteLocationText('unknown', []) : ''),
      isRemote: remote,
      employmentType: firstKnownLabel(
        stringArray(job.employment_statuses)[0],
        EMPLOYMENT_TYPES,
      ),
      salaryMin: positiveAmount(job.min_annual_salary),
      salaryMax: positiveAmount(job.max_annual_salary),
      salaryCurrency:
        stringOr(job.salary_currency, '').trim().toUpperCase() || undefined,
      postedDate: postedDate(job) ?? new Date(Number.NaN),
      seniority: firstKnownLabel(job.seniority, SENIORITY_LEVELS),
      source: THEIRSTACK_SOURCE,
    };
    if (remote) {
      listing.remoteScope = 'unknown';
    } else {
      const code = stringOr(job.country_code, '').trim().toUpperCase();
      if (isCountryCode(code)) {
        listing.country = code;
      }
    }
    return listing;
  }
}

/** A header value as text: a list is joined by commas; anything else is empty. */
function headerText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return Array.isArray(value)
    ? value.filter((item) => typeof item === 'string').join(', ')
    : '';
}

/**
 * The longest reset (seconds, at least 1) among windows with nothing
 * remaining; undefined when no window is used up.
 */
function longestUsedUpReset(
  windows: ReadonlyArray<{ remaining?: string; reset?: string }>,
): number | undefined {
  let longest: number | undefined;
  for (const { remaining, reset } of windows) {
    if (!remaining?.trim() || !reset?.trim()) {
      continue;
    }
    const seconds = Number(reset);
    if (Number(remaining) === 0 && Number.isFinite(seconds) && seconds >= 0) {
      longest = Math.max(longest ?? 1, seconds);
    }
  }
  return longest;
}

/** `metadata.truncated_results` (jobs withheld for lack of credits), else 0. */
function truncatedResults(metadata: unknown): number {
  const value =
    metadata && typeof metadata === 'object'
      ? (metadata as { truncated_results?: unknown }).truncated_results
      : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** `company_object.name`, else the deprecated `company`; empty when neither. */
function companyName(job: TheirStackJob): string {
  const company = job.company_object;
  const name =
    company && typeof company === 'object'
      ? stringOr((company as { name?: unknown }).name, '').trim()
      : '';
  return name || stringOr(job.company, '').trim();
}

/**
 * When a job was posted: `date_posted` (a day, "2026-10-14", read as UTC),
 * else `discovered_at`; undefined when neither is a date.
 */
function postedDate(job: TheirStackJob): Date | undefined {
  for (const value of [job.date_posted, job.discovered_at]) {
    if (typeof value === 'string' && value.trim() !== '') {
      const date = new Date(value.trim());
      if (!Number.isNaN(date.getTime())) {
        return date;
      }
    }
  }
  return undefined;
}

/** A positive finite amount; undefined otherwise. */
function positiveAmount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}
