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
import { JobListing, SalaryPeriod, SearchQuery } from '../../types/job.types';
import { countryCodeFromName } from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import {
  SALARY_PERIOD_MULTIPLIERS,
  annualizeSalary,
  capDescription,
  newestDate,
  normalizeLabel,
  numericJobId,
  remoteLocationText,
  stringOr,
} from '../postings/listing-normalizers';
import { DAY_MS, maxPostingAgeDays } from '../postings/posting.constants';
import { FEED_WAIT_MARGIN_MS, FeedCache, FeedMissingError } from './feed-cache';
import { htmlToText } from './html-text.util';
import {
  ProviderHttpClient,
  readNonNegativeInt,
} from './http/provider-http-client';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * Top level of `GET /api/1.0/search`.
 *
 * @see https://www.reed.co.uk/developers/jobseeker
 */
interface ReedSearchResponse {
  results?: unknown;
  totalResults?: unknown;
}

/** One search result (its description is a snippet); every field is read defensively. */
interface ReedResult {
  jobId?: unknown;
  employerName?: unknown;
  jobTitle?: unknown;
  locationName?: unknown;
  currency?: unknown;
  expirationDate?: unknown;
  date?: unknown;
  jobDescription?: unknown;
  jobUrl?: unknown;
}

/** `GET /api/1.0/jobs/{jobId}`, the parts read. */
interface ReedDetailResponse {
  jobId?: unknown;
  locationName?: unknown;
  minimumSalary?: unknown;
  maximumSalary?: unknown;
  currency?: unknown;
  salaryType?: unknown;
  datePosted?: unknown;
  expirationDate?: unknown;
  partTime?: unknown;
  fullTime?: unknown;
  contractType?: unknown;
  jobDescription?: unknown;
}

/** What a job's detail adds to its listing. */
interface ReedJobDetail {
  /** The full description as plain text; empty when the detail has none. */
  description: string;
  /** A town, where the search result often gives a postcode. */
  location: string;
  currency?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryPeriod?: SalaryPeriod;
  employmentType?: string;
  postedDate?: Date;
  expiresAt?: Date;
}

/** Source id of every listing this provider returns. */
export const REED_SOURCE = 'reed';

/** Name in messages and logs. */
export const REED_LABEL = 'Reed';

/** Name credited next to Reed jobs ("View on Reed"): they link to reed.co.uk. */
export const REED_ATTRIBUTION_NAME = 'Reed';

/**
 * Paging of a search: 25 jobs a page (`resultsToTake`; each job costs a
 * detail request), at most 3 pages (`JOBS_MAX_PAGES_PER_QUERY` caps it
 * lower by default).
 */
export const REED_PAGING: ProviderPaging = { pageSize: 25, maxPages: 3 };

/** How long a job's detail is kept. */
export const REED_DETAIL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Most details one search page waits for at once. With the
 * {@link DEFAULT_MIN_INTERVAL_MS} spacing, details take about 0.5 s each
 * (one took 4.9 s live), so a page of 25 loads in about 7 s while no more
 * than 4 requests of the page are in flight, even when Reed slows down.
 */
export const REED_DETAIL_CONCURRENCY = 4;

const BASE_URL = 'https://www.reed.co.uk';
const SEARCH_PATH = '/api/1.0/search';
const DETAIL_PATH = '/api/1.0/jobs';

/**
 * Default minimum gap between request starts (searches and details).
 * Reed publishes no rate limit and sent no rate headers in 30 live calls;
 * its website terms forbid "flooding", so at most 4 requests start a
 * second. Override with `REED_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 250;

/** Multipliers that turn a detail's `salaryType` into a year. */
const SALARY_TYPES: Record<string, number> = {
  perannum: SALARY_PERIOD_MULTIPLIERS.year,
  permonth: SALARY_PERIOD_MULTIPLIERS.month,
  perweek: SALARY_PERIOD_MULTIPLIERS.week,
  perday: SALARY_PERIOD_MULTIPLIERS.day,
  perhour: SALARY_PERIOD_MULTIPLIERS.hour,
};

/**
 * "Remote" as a word, in a title or a location; not "Remote Sensing" (a
 * field of work, not a way of working).
 */
const REMOTE_WORD = /\bremote\b(?![\s-]+sensing\b)/i;

/** "Hybrid" as a word: a title or location with it is not remote. */
const HYBRID_WORD = /\bhybrid\b/i;

/**
 * Description phrases of a fully remote job: the "#LI-Remote" tag, "fully
 * remote" unless after "not" or "isn't" ("This role is not fully remote").
 */
const REMOTE_PHRASE =
  /#li-remote\b|(?<!\b(?:not|isn['’]?t)\s+)\bfully[\s-]+remote\b/i;

/** A `dd/mm/yyyy` date. */
const DAY_MONTH_YEAR = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/**
 * A Reed date (`dd/mm/yyyy`, "23/10/2026") as midnight UTC of that day;
 * undefined for anything else, an impossible day ("31/02/2026") included.
 */
export function reedDate(value: unknown): Date | undefined {
  const match =
    typeof value === 'string' ? DAY_MONTH_YEAR.exec(value.trim()) : null;
  if (!match) {
    return undefined;
  }
  const [day, month, year] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : undefined;
}

/**
 * Whether a Reed job is remote (Reed has no remote field): its title or
 * location says "remote" without "hybrid" ("Remote Sensing" does not
 * count), or its description says "#LI-Remote" or "fully remote" (not
 * "not fully remote" or "isn't fully remote"). Remote days of a hybrid job
 * ("1 day remote") do not count.
 */
export function reedIsRemote(
  title: string,
  location: string,
  description: string,
): boolean {
  const named = `${title}\n${location}`;
  return (
    (REMOTE_WORD.test(named) && !HYBRID_WORD.test(named)) ||
    REMOTE_PHRASE.test(description)
  );
}

/**
 * Reed.co.uk job search (`REED_API_KEY`, free): UK jobs, so only searches
 * with the United Kingdom as Location are made ({@link canSearch}; Reed
 * answers nothing for Argentina or Buenos Aires).
 *
 * `search` calls `GET /api/1.0/search` with `keywords` = the query text
 * (every word, anywhere in the job), `resultsToTake` 25 and
 * `resultsToSkip` for the page ({@link REED_PAGING}), UK-wide (no
 * `locationName`). Reed has no remote filter, so none is sent: remote work
 * is read from the text ({@link reedIsRemote}). `hasMore` reads
 * `totalResults`. `getJob` always returns null: the public detail page
 * reads the stored posting.
 *
 * A search result's description is a snippet of about 450 characters, so
 * each job is completed from its detail (`GET /api/1.0/jobs/{jobId}`: the
 * full HTML description, a town, the salary with its period, the contract
 * type and hours), kept {@link REED_DETAIL_TTL_MS} long in a
 * {@link FeedCache} by job id. Details load concurrently, at most
 * {@link REED_DETAIL_CONCURRENCY} waited for at once, through the same
 * spaced requests as searches; none starts once the call is aborted or its
 * deadline is near. A job whose detail is blank (`jobId: 0`,
 * Reed's "not found") keeps its snippet (entities decoded,
 * `descriptionComplete: false`) and no salary; so does one whose detail
 * failed or was not loaded by the deadline, and its page is then
 * `incomplete`, so the next search asks again (a detail still loading is
 * kept for it; a failed one is asked again after 10 minutes). A result
 * posted before the max posting age (its search `date`) is not returned,
 * as a date window on the request would leave it out: it gets no detail
 * request, so no quota goes to old jobs, and its snippet never overwrites
 * a job stored complete while it was recent. An undated result is
 * returned. `newestPostedAt` still reads every raw result, so a page of
 * old results only ends the search's paging.
 *
 * The salary comes from the detail only, annualized from its `salaryType`
 * (search amounts have no period); the `yearly*` fields are not read, as
 * for a non-GBP job they are converted to pounds. A job is in the country
 * its location names ("USA"), else in none when it is paid in another
 * currency than GBP, else in the United Kingdom (paid in GBP, or its
 * salary hidden, which leaves no currency). A remote job is restricted to
 * that country (the remote posts read say "UK remote"); without one its
 * reach is unknown. Dates are `dd/mm/yyyy`, read as UTC
 * ({@link reedDate}).
 *
 * Its jobs link to reed.co.uk and credit Reed ({@link attributionName}).
 * No API terms were found and the website terms forbid commercial copying,
 * hence `syndicationAllowed: false`. Failures are thrown as
 * {@link JobProviderError}: a 401 (a bad key) is `not_configured`; others
 * `http`. The key travels as the Basic auth user name (a request header,
 * so errors keep no cause) and is blanked out of every message and log
 * line, in plain and base64 form.
 *
 * @remarks
 * Environment variables:
 * - `REED_API_KEY`: the API key (required)
 * - `REED_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `JOBS_MAX_POSTING_AGE_DAYS`: results posted longer ago are not
 *   returned and get no detail request ({@link maxPostingAgeDays}; the
 *   search service's paging stop reads it too)
 */
@Injectable()
export class ReedProvider implements JobProvider {
  readonly source = REED_SOURCE;
  readonly attributionName = REED_ATTRIBUTION_NAME;
  readonly syndicationAllowed = false;
  /** Each page costs 26 requests: dashboard runs only. */
  readonly publicBoard = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly paging = REED_PAGING;

  private readonly logger = new LoggerService(ReedProvider.name);
  private readonly apiKey: string;
  /** Results posted longer ago are left out (`JOBS_MAX_POSTING_AGE_DAYS`). */
  private readonly maxPostingAgeMs: number;
  private readonly http: ProviderHttpClient;
  /** Job details by job id. */
  private readonly details = new FeedCache<ReedJobDetail>({
    ttlMs: REED_DETAIL_TTL_MS,
  });

  constructor() {
    this.apiKey = process.env.REED_API_KEY?.trim() ?? '';
    this.maxPostingAgeMs = maxPostingAgeDays() * DAY_MS;
    this.http = new ProviderHttpClient({
      source: REED_SOURCE,
      label: 'Reed API',
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.REED_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      requestHeaders: () => ({ Authorization: `Basic ${this.basicToken()}` }),
      // A response body could echo the key, plain or encoded.
      secretValues: () => [this.apiKey, this.basicToken()],
      // A bad key.
      refusalStatuses: [401],
      logRefusalsOnce: true,
    });
  }

  /**
   * Search UK jobs on Reed and complete them from their details.
   *
   * @param query - Query text; `filters.country` must be GB
   * @param options - Abort signal and deadline: details not loaded by
   *   then leave their job with its snippet (a started one keeps loading,
   *   no other starts)
   * @returns Normalized listings; empty, without a request, for another
   *   Location
   * @throws JobProviderError when the key is missing (`not_configured`),
   *   the API refuses the key (`not_configured`) or fails after the retry,
   *   or the response has an unexpected shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page of {@link search} (`page` 1 to 3). `hasMore` reads the raw
   * `totalResults`; `newestPostedAt` is the newest raw search `date`; the
   * page is `incomplete` when a detail failed or was not loaded in time.
   * A result whose search `date` is past the max posting age is left out,
   * with no detail request, and leaves the page complete.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    this.assertConfigured();
    if (!this.canSearch(query)) {
      this.logger.debug(
        `${REED_LABEL} searches the United Kingdom only, not ${query.filters?.country ?? 'a search without a Location'}: not searched`,
      );
      return { listings: [], hasMore: false };
    }
    if (page > REED_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }

    const text = query.query.trim();
    const response = await this.http.get<ReedSearchResponse>(
      SEARCH_PATH,
      {
        keywords: text,
        resultsToTake: String(REED_PAGING.pageSize),
        resultsToSkip: String((page - 1) * REED_PAGING.pageSize),
      },
      callOptions,
    );
    const results = response?.results;
    if (!Array.isArray(results)) {
      this.logger.warn(`${REED_LABEL} returned unexpected response structure`);
      throw new JobProviderError(
        REED_SOURCE,
        'invalid_response',
        `${REED_LABEL} returned unexpected response structure`,
      );
    }

    const readable: ReedResult[] = [];
    const ids = new Set<string>();
    for (const result of results as unknown[]) {
      const id =
        result && typeof result === 'object'
          ? this.readableId(result as ReedResult)
          : null;
      if (id && !ids.has(id)) {
        ids.add(id);
        readable.push(result as ReedResult);
      }
    }
    if (results.length > 0 && readable.length === 0) {
      // A changed result shape, not "nothing matched": fail, so it is not query-logged.
      const reason = `none of the ${results.length} jobs of the page could be read`;
      this.logger.warn(`${REED_LABEL}: ${reason}`);
      throw new JobProviderError(
        REED_SOURCE,
        'invalid_response',
        `${REED_LABEL}: ${reason}`,
      );
    }

    // A job posted before the max age is not returned, as a date window on
    // the request would leave it out: no detail, no quota, and no snippet
    // overwriting a job stored complete while it was recent.
    const cutoff = Date.now() - this.maxPostingAgeMs;
    const jobIds = [...ids];
    const kept = readable.flatMap((result, index) => {
      const posted = reedDate(result.date);
      return posted === undefined || posted.getTime() >= cutoff
        ? [{ result, id: jobIds[index] }]
        : [];
    });
    const recent = kept.map(({ id }) => id);
    const loaded = await this.loadDetails(recent, callOptions);
    const outcomes = new Map(recent.map((id, index) => [id, loaded[index]]));
    const listings: JobListing[] = [];
    let notLoaded = 0;
    let failed = 0;
    kept.forEach(({ result, id }) => {
      const outcome = outcomes.get(id);
      let detail: ReedJobDetail | undefined;
      if (outcome?.status === 'fulfilled') {
        detail = outcome.value;
        notLoaded += detail === undefined ? 1 : 0;
      } else if (outcome && !(outcome.reason instanceof FeedMissingError)) {
        failed += 1;
      }
      listings.push(this.normalizeJob(result, detail));
    });
    if (failed > 0) {
      this.logger.warn(
        `${REED_LABEL}: ${failed} of ${recent.length} job details failed to load; their snippets are kept`,
      );
    }
    if (notLoaded > 0) {
      this.logger.debug(
        `${REED_LABEL} "${text}" page ${page}: ${notLoaded} details not loaded yet; their snippets kept`,
      );
    }

    const total = response.totalResults;
    const hasMore =
      typeof total === 'number' && Number.isFinite(total)
        ? page * REED_PAGING.pageSize < total
        : results.length >= REED_PAGING.pageSize;
    // From every raw result, those left out above too: a result left out
    // has a date, so a page of old results only always carries its date,
    // and the search service asks for no further page after it.
    const newestPostedAt = newestDate(
      (results as unknown[]).map((result) =>
        result && typeof result === 'object'
          ? reedDate((result as ReedResult).date)
          : undefined,
      ),
    );
    const answer: ProviderPage = newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
    return notLoaded + failed > 0 ? { ...answer, incomplete: true } : answer;
  }

  /**
   * Whether {@link search} would make a request: only with the United
   * Kingdom as Location.
   */
  canSearch(query: SearchQuery): boolean {
    return query.filters?.country === 'GB';
  }

  /** Reed jobs are searched, not looked up: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn('REED_API_KEY is not set: Reed calls are disabled');
      throw new JobProviderError(
        REED_SOURCE,
        'not_configured',
        'REED_API_KEY is not set',
      );
    }
  }

  /** The Basic auth credentials: the key as user name, no password. */
  private basicToken(): string {
    return Buffer.from(`${this.apiKey}:`).toString('base64');
  }

  /** A result's job id, or null without an id, a title or a usable URL. */
  private readableId(result: ReedResult): string | null {
    const id = numericJobId(result.jobId);
    if (
      !id ||
      !stringOr(result.jobTitle, '').trim() ||
      !httpUrlOrEmpty(result.jobUrl)
    ) {
      this.logger.debug(
        `${REED_LABEL} job without an id, a title or a URL skipped`,
      );
      return null;
    }
    return id;
  }

  /**
   * The details of the jobs `ids`, in order, at most
   * {@link REED_DETAIL_CONCURRENCY} waited for at once: each one's detail,
   * undefined when it was not loaded by the deadline (it keeps loading),
   * or the error it failed with. Once `signal` aborts or the deadline is
   * {@link FEED_WAIT_MARGIN_MS} away, no other detail is started, so no
   * request queued for a page already answered holds the request spacing
   * that later searches wait for: the rest get what memory already holds
   * ({@link FeedCache.peek}), else undefined.
   */
  private async loadDetails(
    ids: readonly string[],
    { signal, deadline }: ProviderCallOptions,
  ): Promise<PromiseSettledResult<ReedJobDetail | undefined>[]> {
    const outcomes = ids.map(
      (): PromiseSettledResult<ReedJobDetail | undefined> => ({
        status: 'fulfilled',
        value: undefined,
      }),
    );
    const stopped = (): boolean =>
      signal?.aborted === true ||
      (deadline !== undefined && deadline - FEED_WAIT_MARGIN_MS <= Date.now());
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < ids.length && !stopped()) {
        const index = next;
        next += 1;
        try {
          const value = await this.details.get(
            ids[index],
            () => this.loadDetailLogged(ids[index]),
            { signal, deadline },
          );
          outcomes[index] = { status: 'fulfilled', value };
        } catch (error: unknown) {
          outcomes[index] = { status: 'rejected', reason: error };
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(REED_DETAIL_CONCURRENCY, ids.length) },
        worker,
      ),
    );
    for (let index = next; index < ids.length; index += 1) {
      outcomes[index] = this.details.peek(ids[index]) ?? outcomes[index];
    }
    return outcomes;
  }

  /**
   * {@link loadDetail}, logging a failure once at debug (the HTTP client
   * already warns on a failed request, and {@link searchPage} once per
   * page): the detail cache remembers it (a blank job for a day, another
   * failure for 10 minutes), so the detail is not asked for again
   * meanwhile.
   */
  private async loadDetailLogged(id: string): Promise<ReedJobDetail> {
    try {
      return await this.loadDetail(id);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      this.logger.debug(
        error instanceof FeedMissingError
          ? `${REED_LABEL}: job ${id} not found (${reason}); its snippet is kept until ${new Date(Date.now() + this.details.missingTtlMs).toISOString()}`
          : `${REED_LABEL}: job ${id} detail failed to load (${reason}); next try after ${new Date(Date.now() + this.details.failureTtlMs).toISOString()}`,
      );
      throw error;
    }
  }

  /**
   * A job's detail as listing fields.
   *
   * @throws FeedMissingError for a blank job (`jobId: 0`)
   * @throws JobProviderError when the request fails, or
   *   (`invalid_response`) when the detail has no job id
   */
  private async loadDetail(id: string): Promise<ReedJobDetail> {
    const detail = await this.http.get<ReedDetailResponse>(
      `${DETAIL_PATH}/${encodeURIComponent(id)}`,
      {},
    );
    if (detail?.jobId === 0) {
      throw new FeedMissingError('blank job (jobId 0)');
    }
    if (!detail || typeof detail !== 'object' || !numericJobId(detail.jobId)) {
      throw new JobProviderError(
        REED_SOURCE,
        'invalid_response',
        `${REED_LABEL} job ${id} detail has no job id`,
      );
    }
    const salary = annualizeSalary(
      detail.minimumSalary,
      detail.maximumSalary,
      detail.salaryType,
      SALARY_TYPES,
    );
    return {
      description: htmlToText(stringOr(detail.jobDescription, '')),
      location: stringOr(detail.locationName, '').trim(),
      currency: stringOr(detail.currency, '').trim().toUpperCase() || undefined,
      salaryMin: salary.min,
      salaryMax: salary.max,
      salaryPeriod: salary.period,
      employmentType: employmentType(detail),
      postedDate: reedDate(detail.datePosted),
      expiresAt: reedDate(detail.expirationDate),
    };
  }

  /**
   * One readable search result as a listing, completed from its `detail`
   * when loaded; else with its snippet, `descriptionComplete: false` and
   * no salary.
   */
  private normalizeJob(
    result: ReedResult,
    detail: ReedJobDetail | undefined,
  ): JobListing {
    const title = stringOr(result.jobTitle, '').trim();
    const location =
      detail?.location || stringOr(result.locationName, '').trim();
    const description =
      detail?.description || htmlToText(stringOr(result.jobDescription, ''));
    const currency =
      detail?.currency ??
      (stringOr(result.currency, '').trim().toUpperCase() || undefined);
    // A hidden salary has no currency: only another currency rules out GB.
    const country =
      countryCodeFromName(location) ??
      (currency !== undefined && currency !== 'GBP' ? undefined : 'GB');
    const hasSalary =
      detail?.salaryMin !== undefined || detail?.salaryMax !== undefined;

    const listing: JobListing = {
      id: numericJobId(result.jobId) as string,
      title,
      company:
        htmlToText(stringOr(result.employerName, '')) || 'Unknown Company',
      description: capDescription(description || 'No description available.'),
      url: httpUrlOrEmpty(result.jobUrl),
      location,
      isRemote: reedIsRemote(title, location, description),
      employmentType: detail?.employmentType,
      salaryMin: detail?.salaryMin,
      salaryMax: detail?.salaryMax,
      salaryPeriod: detail?.salaryPeriod,
      salaryCurrency: hasSalary ? currency : undefined,
      postedDate:
        detail?.postedDate ?? reedDate(result.date) ?? new Date(Number.NaN),
      source: REED_SOURCE,
    };
    const expiresAt = detail?.expiresAt ?? reedDate(result.expirationDate);
    if (expiresAt) {
      listing.expiresAt = expiresAt;
    }
    if (!detail?.description) {
      listing.descriptionComplete = false;
    }
    if (listing.isRemote) {
      const codes = country ? [country] : [];
      const scope = country ? 'restricted' : 'unknown';
      listing.remoteScope = scope;
      listing.locationRestrictions = codes;
      listing.location = remoteLocationText(scope, codes);
    } else if (country) {
      listing.country = country;
    }
    return listing;
  }
}

/**
 * The employment type of a detail: a contract or temporary job is
 * `CONTRACTOR`; else part time is `PARTTIME` and full time `FULLTIME`.
 */
function employmentType(detail: ReedDetailResponse): string | undefined {
  const contract = normalizeLabel(detail.contractType);
  if (contract === 'contract' || contract === 'temporary') {
    return 'CONTRACTOR';
  }
  if (detail.partTime === true && detail.fullTime !== true) {
    return 'PARTTIME';
  }
  return detail.fullTime === true ? 'FULLTIME' : undefined;
}
