/**
 * Deprecated on 2026-10-14: JSearch returned no results for Argentina
 * (`country=ar`). It searches one country per call and defaults to the US,
 * so it only served US jobs. The postings it stored stay.
 *
 * It still compiles and its spec still runs, but it is in neither
 * `JobsSharedModule` nor `createProviderRegistry`. To re-enable it, add
 * `JSearchProvider` to the `JobsSharedModule` providers and to the
 * registry factory's `inject` list, take it as a parameter of
 * `createProviderRegistry` and register it when `JSEARCH_API_KEY` is set.
 * See `README.md` in this folder.
 */
import axios, { AxiosInstance } from 'axios';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderSearchFilter,
} from '../../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../../types/job.types';
import { isCountryCode } from '../../countries/countries.util';
import { JobProviderError } from '../../errors/job-errors';
import { RequestSpacer } from '../request-spacer';
import { httpUrlOrEmpty } from '../safe-url.util';

/**
 * Raw response shape from the JSearch API (RapidAPI).
 *
 * @see https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch
 */
interface JSearchApiResponse {
  status: string;
  /**
   * `/search-v2` wraps the jobs as `{ jobs, cursor }`; `/job-details` (and the
   * retired `/search`) return the array directly.
   */
  data: JSearchJobData[] | { jobs?: JSearchJobData[]; cursor?: string };
}

interface JSearchJobData {
  job_id: string;
  job_title: string;
  employer_name: string;
  job_description: string;
  job_apply_link: string;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_is_remote?: boolean;
  job_posted_at_datetime_utc?: string;
  job_min_salary?: number;
  job_max_salary?: number;
  job_salary_currency?: string;
  /** Period the salary amounts are quoted in: HOUR, DAY, WEEK, MONTH or YEAR. */
  job_salary_period?: string;
  employer_logo?: string;
  /** v2 returns a label such as "Full-time" or "Full-time and Contractor". */
  job_employment_type?: string;
  job_employment_types?: string[];
}

/** Source id of every listing this provider returns. */
export const JSEARCH_SOURCE = 'jsearch';

/** Full descriptions are kept, capped at this many characters. */
export const JSEARCH_MAX_DESCRIPTION_LENGTH = 12000;

/** Job search endpoint. The original `/search` now answers 404. */
const SEARCH_PATH = '/search-v2';

/** Retry configuration */
const MAX_RETRIES = 2;
const INITIAL_RETRY_DELAY_MS = 1000;
// Per-attempt HTTP timeout; observed JSearch latency is 6 to 8 seconds.
const REQUEST_TIMEOUT_MS = 20000;

/**
 * Default minimum gap between JSearch request starts. The RapidAPI free plan
 * answers 429 to bursts (5 of 6 parallel calls in one second), so a search's
 * queries are spaced out rather than fired together. Override with
 * `JSEARCH_MIN_INTERVAL_MS` (0 disables spacing on plans with higher limits).
 */
const DEFAULT_MIN_INTERVAL_MS = 1100;

/** Employment type labels from the API, mapped to the enum the app uses. */
const EMPLOYMENT_TYPE_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/^FULLTIME$|FULL.?TIME/i, 'FULLTIME'],
  [/^PARTTIME$|PART.?TIME/i, 'PARTTIME'],
  [/CONTRACT/i, 'CONTRACTOR'],
  [/INTERN/i, 'INTERN'],
];

/**
 * Multipliers that turn a per-period salary into an annual amount.
 * Hourly assumes 2080 working hours (52 weeks of 40 hours), daily 260 days.
 */
const SALARY_PERIOD_TO_ANNUAL: Record<string, number> = {
  HOUR: 2080,
  DAY: 260,
  WEEK: 52,
  MONTH: 12,
  YEAR: 1,
};

/**
 * JSearch job board provider.
 *
 * Integrates with the JSearch API via RapidAPI to search for job listings
 * and normalizes them into the unified JobListing shape.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Requires the following environment variables:
 * - `JSEARCH_API_KEY`: your RapidAPI API key (required)
 * - `JSEARCH_API_HOST`: the JSearch API host (default: jsearch.p.rapidapi.com)
 * - `JSEARCH_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class JSearchProvider implements JobProvider {
  readonly source = JSEARCH_SOURCE;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];

  private readonly logger = new LoggerService(JSearchProvider.name);
  private readonly httpClient: AxiosInstance;
  private readonly apiKey: string;
  private readonly apiHost: string;
  private readonly spacer: RequestSpacer;

  constructor() {
    this.apiKey = process.env.JSEARCH_API_KEY || '';
    this.apiHost = process.env.JSEARCH_API_HOST || 'jsearch.p.rapidapi.com';
    this.spacer = new RequestSpacer(
      JSEARCH_SOURCE,
      this.readMinInterval(process.env.JSEARCH_MIN_INTERVAL_MS),
    );

    this.httpClient = axios.create({
      baseURL: `https://${this.apiHost}`,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        'X-RapidAPI-Key': this.apiKey,
        'X-RapidAPI-Host': this.apiHost,
      },
    });
  }

  /**
   * Search for jobs via the JSearch API.
   *
   * @param query - The search query with optional filters
   * @param options - Abort signal; an aborted call stops retrying
   * @returns Normalized JobListing array (empty when nothing matched)
   * @throws JobProviderError when the key is missing, the API fails after
   *   retries, or the response has an unexpected shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    this.assertConfigured();
    const response = await this.requestWithRetry(
      SEARCH_PATH,
      this.buildSearchParams(query),
      options,
    );
    return this.transformResponse(response);
  }

  /**
   * Fetch one job via `GET /job-details?job_id=<id>`.
   *
   * @returns The listing, or `null` when JSearch does not know the id
   * @throws JobProviderError on any other failure
   */
  async getJob(
    externalId: string,
    options: ProviderCallOptions = {},
  ): Promise<JobListing | null> {
    this.assertConfigured();

    let response: JSearchApiResponse;
    try {
      response = await this.requestWithRetry(
        '/job-details',
        { job_id: externalId },
        options,
      );
    } catch (error) {
      if (error instanceof JobProviderError && error.status === 404) {
        return null;
      }
      throw error;
    }

    const [job] = this.transformResponse(response);
    // The lookup was by this id, so the returned job is that job even when
    // the payload omits `job_id` (which would otherwise get a generated id).
    return job ? { ...job, id: externalId } : null;
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn(
        'JSEARCH_API_KEY is not set: JSearch calls are disabled',
      );
      throw new JobProviderError(
        JSEARCH_SOURCE,
        'not_configured',
        'JSEARCH_API_KEY is not set',
      );
    }
  }

  /** Map the query and its filters to JSearch API parameters. */
  private buildSearchParams(query: SearchQuery): Record<string, unknown> {
    // `/search-v2` paginates with a cursor and ignores `page`; the first
    // page is all a search uses.
    const params: Record<string, unknown> = {
      query: query.query,
      num_pages: '1',
    };

    if (query.filters) {
      if (query.filters.location) {
        params.location = query.filters.location;
      }
      // JSearch searches one country per call (default `us`), as a
      // lowercase ISO code.
      if (query.filters.country) {
        params.country = query.filters.country.toLowerCase();
      }
      // v2 renamed `remote_jobs_only` to `work_from_home` and silently
      // ignores the old name. Only `true` narrows the search; on-site-only
      // filtering is applied to the results instead.
      if (query.filters.remote === true) {
        params.work_from_home = true;
      }
      if (query.filters.datePosted && query.filters.datePosted !== 'any') {
        params.date_posted = query.filters.datePosted;
      }
      if (
        query.filters.employmentType &&
        query.filters.employmentType.length > 0
      ) {
        params.employment_types = query.filters.employmentType.join(',');
      }
    }

    return params;
  }

  /**
   * GET from the JSearch API with retry and exponential backoff.
   *
   * Only transient failures are retried (network errors, timeouts, HTTP 408
   * and 5xx). A 4xx such as 404 fails fast, and so does 429: retrying a rate
   * limit inside one search only spends more quota. Every attempt waits for
   * its turn in the shared {@link RequestSpacer}, which refuses it when it
   * could not start before `deadline`. Once `signal` is aborted the request
   * is cancelled and no further attempt is made.
   */
  private async requestWithRetry(
    path: string,
    params: Record<string, unknown>,
    { signal, deadline }: ProviderCallOptions,
  ): Promise<JSearchApiResponse> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await this.spacer.acquire({ signal, deadline });
      if (signal?.aborted) {
        break;
      }
      try {
        const { data } = await this.httpClient.get<JSearchApiResponse>(path, {
          params,
          signal,
        });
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

        const delay = INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt);
        this.logger.warn(
          `JSearch API request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}: ${this.describeFailure(error)}), retrying in ${delay}ms...`,
        );
        await this.delay(delay, signal);
        if (signal?.aborted) {
          break;
        }
      }
    }

    if (signal?.aborted) {
      throw new JobProviderError(
        JSEARCH_SOURCE,
        'timeout',
        'JSearch API request was aborted',
        { cause: lastError },
      );
    }
    throw this.toProviderError(lastError);
  }

  private readMinInterval(raw: string | undefined): number {
    if (raw === undefined || raw.trim() === '') {
      return DEFAULT_MIN_INTERVAL_MS;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0
      ? Math.floor(parsed)
      : DEFAULT_MIN_INTERVAL_MS;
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

  private isRetryable(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return true;
    }
    const status = error.response?.status;
    return status === undefined || status === 408 || status >= 500;
  }

  /**
   * Classify a request failure as a {@link JobProviderError} and log it.
   */
  private toProviderError(error: unknown): JobProviderError {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;

      if (status === 429) {
        this.logger.warn('JSearch API rate limit exceeded (HTTP 429)');
        return new JobProviderError(
          JSEARCH_SOURCE,
          'rate_limited',
          'JSearch API rate limit exceeded (HTTP 429)',
          { status, cause: error },
        );
      }

      if (
        status === undefined &&
        (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
      ) {
        this.logger.warn(`JSearch API request timed out: ${error.message}`);
        return new JobProviderError(
          JSEARCH_SOURCE,
          'timeout',
          'JSearch API request timed out',
          { cause: error },
        );
      }

      const message = `JSearch API error: HTTP ${status ?? 'unknown'}: ${error.message}`;
      this.logger.warn(message);
      return new JobProviderError(JSEARCH_SOURCE, 'http', message, {
        status,
        cause: error,
      });
    }

    const reason = error instanceof Error ? error.message : 'unknown error';
    const message = `JSearch API error: ${reason}`;
    this.logger.warn(message);
    return new JobProviderError(JSEARCH_SOURCE, 'http', message, {
      cause: error,
    });
  }

  /**
   * Transform raw JSearch API response into normalized JobListing array.
   *
   * @throws JobProviderError (`invalid_response`) when `data` is not an array
   */
  private transformResponse(response: JSearchApiResponse): JobListing[] {
    const data = response?.data;
    const jobs = Array.isArray(data)
      ? data
      : data && typeof data === 'object' && Array.isArray(data.jobs)
        ? data.jobs
        : undefined;

    if (!jobs) {
      this.logger.warn('JSearch API returned unexpected response structure');
      throw new JobProviderError(
        JSEARCH_SOURCE,
        'invalid_response',
        'JSearch API returned unexpected response structure',
      );
    }

    return jobs
      .filter((job) => !!job && typeof job === 'object')
      .map((job) => this.normalizeJob(job));
  }

  /**
   * Normalize a single JSearch job entry into a JobListing.
   */
  private normalizeJob(job: JSearchJobData): JobListing {
    const toAnnual = this.annualMultiplier(job.job_salary_period);

    return {
      id:
        job.job_id ||
        `jsearch-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      title: job.job_title?.trim() || 'Untitled Position',
      company: job.employer_name?.trim() || 'Unknown Company',
      description: this.capDescription(
        job.job_description || 'No description available.',
      ),
      url: httpUrlOrEmpty(job.job_apply_link),
      location: this.buildLocation(job),
      isRemote:
        typeof job.job_is_remote === 'boolean' ? job.job_is_remote : undefined,
      employmentType: this.normalizeEmploymentType(job),
      salaryMin: this.annualize(job.job_min_salary, toAnnual),
      salaryMax: this.annualize(job.job_max_salary, toAnnual),
      salaryCurrency: job.job_salary_currency ?? undefined,
      postedDate: job.job_posted_at_datetime_utc
        ? new Date(job.job_posted_at_datetime_utc)
        : new Date(),
      country: this.onSiteCountry(job),
      source: JSEARCH_SOURCE,
    };
  }

  /** ISO code of an on-site job's country, when JSearch reports a valid one. */
  private onSiteCountry(job: JSearchJobData): string | undefined {
    const code =
      typeof job.job_country === 'string'
        ? job.job_country.trim().toUpperCase()
        : '';
    return !job.job_is_remote && isCountryCode(code) ? code : undefined;
  }

  /**
   * The job's primary employment type as `FULLTIME`, `PARTTIME`,
   * `CONTRACTOR` or `INTERN`. v2 reports labels ("Full-time and
   * Contractor"), so the first recognizable one wins; an unrecognized label
   * is kept as reported.
   */
  private normalizeEmploymentType(job: JSearchJobData): string | undefined {
    const candidates = [
      ...(Array.isArray(job.job_employment_types)
        ? job.job_employment_types
        : []),
      job.job_employment_type,
    ].filter(
      (value): value is string =>
        typeof value === 'string' && value.trim() !== '',
    );

    for (const candidate of candidates) {
      const match = EMPLOYMENT_TYPE_PATTERNS.find(([pattern]) =>
        pattern.test(candidate),
      );
      if (match) {
        return match[1];
      }
    }
    return candidates[0]?.trim();
  }

  /**
   * Multiplier for the salary period, or `undefined` when the period is
   * missing or unrecognized (amounts are then left as reported).
   */
  private annualMultiplier(period: string | undefined): number | undefined {
    if (typeof period !== 'string') {
      return undefined;
    }
    return SALARY_PERIOD_TO_ANNUAL[period.trim().toUpperCase()];
  }

  private annualize(
    amount: number | undefined,
    multiplier: number | undefined,
  ): number | undefined {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      return undefined;
    }
    return multiplier === undefined ? amount : Math.round(amount * multiplier);
  }

  /**
   * Build a human-readable location string from JSearch location fields.
   */
  private buildLocation(job: JSearchJobData): string {
    const parts: string[] = [];

    if (job.job_is_remote) {
      parts.push('Remote');
    }

    if (job.job_city) {
      parts.push(job.job_city);
    }

    if (job.job_state) {
      parts.push(job.job_state);
    }

    if (job.job_country && !job.job_is_remote) {
      parts.push(job.job_country);
    }

    return parts.length > 0 ? parts.join(', ') : 'Location not specified';
  }

  /**
   * Cap the description at {@link JSEARCH_MAX_DESCRIPTION_LENGTH} characters,
   * including the trailing ellipsis when it is cut.
   */
  private capDescription(description: string): string {
    if (description.length <= JSEARCH_MAX_DESCRIPTION_LENGTH) {
      return description;
    }
    return (
      description.substring(0, JSEARCH_MAX_DESCRIPTION_LENGTH - 1).trimEnd() +
      '…'
    );
  }

  /**
   * Promise-based delay for retry backoff. Resolves early, and clears its
   * timer, when `signal` is aborted.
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
