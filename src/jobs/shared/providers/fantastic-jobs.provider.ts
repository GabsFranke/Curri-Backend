import axios, { AxiosInstance } from 'axios';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderSearchFilter,
} from '../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../types/job.types';
import { Seniority } from '../../types/job-search.types';
import {
  countryCodeFromName,
  countryName,
  isCountryCode,
} from '../countries/countries.util';
import { regionCountryCodes } from '../countries/regions';
import { JobProviderError } from '../errors/job-errors';
import { htmlToText } from './html-text.util';
import { RequestSpacer, retryAfterMs } from './request-spacer';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * One job of `GET /v1/active-ats` or `GET /v1/active-jb` (both answer a JSON
 * array of jobs); every field is read defensively.
 *
 * @see https://data.fantastic.jobs/openapi
 */
export interface FantasticJob {
  id?: unknown;
  title?: unknown;
  organization?: unknown;
  url?: unknown;
  description_text?: unknown;
  description_html?: unknown;
  date_posted?: unknown;
  date_valid_through?: unknown;
  locations_derived?: unknown;
  countries_derived?: unknown;
  location_type?: unknown;
  employment_type?: unknown;
  ai_employment_type?: unknown;
  ai_work_arrangement?: unknown;
  ai_remote_location?: unknown;
  ai_remote_location_derived?: unknown;
  ai_experience_level?: unknown;
  ai_salary_min_value?: unknown;
  ai_salary_max_value?: unknown;
  ai_salary_value?: unknown;
  ai_salary_currency?: unknown;
  ai_salary_unit_text?: unknown;
  /** Job boards only: the board's own seniority label. */
  seniority?: unknown;
  /** Job boards only: true when the job is also listed on a career site. */
  ats_duplicate?: unknown;
}

/** Where a job is done, from `ai_work_arrangement`. */
export type WorkArrangement = 'remote' | 'hybrid' | 'onsite';

/** Who may apply to a remote job, from its remote location entries. */
export interface FantasticReach {
  remoteScope: RemoteScope;
  /** ISO codes, sorted. */
  locationRestrictions: string[];
  /** The listing's location line. */
  location: string;
}

/** Source id of every listing this provider returns. */
export const FANTASTIC_SOURCE = 'fantastic';

/** Full descriptions are kept, capped at this many characters. */
export const FANTASTIC_MAX_DESCRIPTION_LENGTH = 12000;

/** Jobs asked for per endpoint when `FANTASTIC_JOBS_LIMIT` is unset or invalid. */
export const DEFAULT_FANTASTIC_JOBS_LIMIT = 25;

/**
 * Query-log freshness when `FANTASTIC_QUERY_TTL_MS` is unset or invalid.
 * Every request spends a metered quota.
 */
export const DEFAULT_FANTASTIC_QUERY_TTL_MS = 6 * 60 * 60 * 1000;

/** The career-site (ATS) endpoint, searched first. */
export const FANTASTIC_ATS_PATH = '/v1/active-ats';
/** The job-board endpoint (LinkedIn, Wellfound, Y Combinator). */
export const FANTASTIC_JB_PATH = '/v1/active-jb';

const DEFAULT_BASE_URL = 'https://data.fantastic.jobs';

/** Jobs posted in the last seven days. */
const TIME_FRAME = '7d';

/** Most jobs the API returns per request. */
const MAX_LIMIT = 1000;

/** One retry, one second after the failed attempt. */
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 1000;
// Per-attempt HTTP timeout.
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Default minimum gap between request starts (the API allows 600 requests a
 * minute). A 429 pauses every request for its `Retry-After` (default 60 s).
 * Override with `FANTASTIC_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 500;

const USER_AGENT = 'Curri-JobSearch/1.0 (server-side job search for Curri)';

/** Employment types by `ai_employment_type` value or normalized label. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contractor: 'CONTRACTOR',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/** `ai_work_arrangement` values. */
const WORK_ARRANGEMENTS: Record<string, WorkArrangement> = {
  'remote solely': 'remote',
  'remote ok': 'remote',
  hybrid: 'hybrid',
  'on-site': 'onsite',
};

/**
 * `ai_experience_level` (years of experience asked for) as a seniority and
 * the minimum years.
 */
const EXPERIENCE_LEVELS: Record<
  string,
  { seniority: Seniority; minYears: number }
> = {
  '0-2': { seniority: 'entry', minYears: 0 },
  '2-5': { seniority: 'mid', minYears: 2 },
  '5-10': { seniority: 'senior', minYears: 5 },
  '10+': { seniority: 'lead', minYears: 10 },
};

/**
 * Job-board seniority labels (LinkedIn's, in English, Spanish and
 * Portuguese) that say more than the years: internships and director
 * roles. Normalized: lowercase letters only, accents removed.
 */
const BOARD_LEVELS: Record<string, Seniority> = {
  internship: 'intern',
  practicas: 'intern',
  estagio: 'intern',
  director: 'director',
  diretor: 'director',
  executive: 'director',
  ejecutivo: 'director',
  executivo: 'director',
};

/** Job-board labels of entry-level roles, used when the years are missing. */
const BOARD_ENTRY_LEVELS = new Set([
  'entrylevel',
  'sinexperiencia',
  'niveldeentrada',
]);

/**
 * Multipliers that turn a per-unit salary into an annual amount.
 * Hourly assumes 2080 working hours (52 weeks of 40 hours), daily 260 days.
 */
const SALARY_UNIT_TO_ANNUAL: Record<string, number> = {
  YEAR: 1,
  MONTH: 12,
  WEEK: 52,
  DAY: 260,
  HOUR: 2080,
};

/**
 * Remote location entries that open a job to everyone: "Worldwide",
 * "Anywhere (in the world)", "Global", but not "Anywhere in Latin America".
 */
const WORLDWIDE =
  /\b(worldwide|anywhere|global|globally)\b(?!\s+in\b(?!\s+the\s+world\b))/i;
/** "Anywhere in" and the like before the place an entry is limited to. */
const ANYWHERE_IN =
  /^.*\b(worldwide|anywhere|global|globally)\s+in\s+(the\s+)?/i;

/** Location restriction lists shown in full up to this many countries. */
const MAX_NAMED_COUNTRIES = 3;

/**
 * The work arrangement of a job: `Remote Solely` and `Remote OK` are
 * remote, `Hybrid` hybrid, `On-site` on-site. Without one, a
 * `TELECOMMUTE` location type is remote; otherwise undefined.
 */
export function fantasticArrangement(
  job: Pick<FantasticJob, 'ai_work_arrangement' | 'location_type'>,
): WorkArrangement | undefined {
  const arrangement =
    typeof job.ai_work_arrangement === 'string'
      ? WORK_ARRANGEMENTS[job.ai_work_arrangement.trim().toLowerCase()]
      : undefined;
  if (arrangement) {
    return arrangement;
  }
  return job.location_type === 'TELECOMMUTE' ? 'remote' : undefined;
}

/**
 * Who may apply to a remote job, from `ai_remote_location_derived` (else
 * `ai_remote_location`): never from the job's own office location. An
 * entry that says worldwide or anywhere makes it worldwide, unless it goes
 * on "in <place>" ("Anywhere in Latin America" counts as that place); a
 * region name
 * ("Latin America", "EMEA") expands to its countries; any other entry
 * counts by its last comma part as a country name ("Rosario, Santa Fe,
 * Argentina" is AR). Time zones ("CET time zone") and other entries are
 * ignored. Restricted when any code results, unknown when none does.
 *
 * The location line is "Remote, worldwide", "Remote" (unknown), or the
 * Himalayas format of country names ("Remote: Argentina, Uruguay"; past
 * three names "Remote: A, B +N"), with any region named first as written
 * and nothing capped then ("Remote: Latin America, Spain").
 */
export function fantasticReach(
  job: Pick<FantasticJob, 'ai_remote_location' | 'ai_remote_location_derived'>,
): FantasticReach {
  const derived = stringArray(job.ai_remote_location_derived);
  const entries =
    derived.length > 0 ? derived : stringArray(job.ai_remote_location);

  if (entries.some((entry) => WORLDWIDE.test(entry))) {
    return {
      remoteScope: 'worldwide',
      locationRestrictions: [],
      location: 'Remote, worldwide',
    };
  }

  const codes = new Set<string>();
  const regions: string[] = [];
  const countries: string[] = [];
  for (const raw of entries) {
    // "Anywhere in Latin America" is limited to Latin America.
    const entry = raw.replace(ANYWHERE_IN, '').trim();
    const region = regionCountryCodes(entry);
    if (region) {
      region.forEach((code) => codes.add(code));
      regions.push(entry.trim());
      continue;
    }
    const parts = entry.split(',');
    const code = countryCodeFromName(parts[parts.length - 1]);
    if (code) {
      codes.add(code);
      countries.push(code);
    }
  }

  const restrictions = [...codes].sort();
  if (restrictions.length === 0) {
    return {
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: 'Remote',
    };
  }
  const countryNames = [...new Set(countries)]
    .map(countryName)
    .sort((a, b) => a.localeCompare(b, 'en'));
  return {
    remoteScope: 'restricted',
    locationRestrictions: restrictions,
    location:
      regions.length > 0
        ? `Remote: ${[...new Set([...regions, ...countryNames])].join(', ')}`
        : remoteLocationText(countryNames),
  };
}

/**
 * Seniority and minimum years of a job. `ai_experience_level` gives both
 * ('0-2' entry and 0, '2-5' mid and 2, '5-10' senior and 5, '10+' lead and
 * 10). A job board's own `seniority` label refines the level only where
 * years cannot tell: an internship is intern, a director or executive role
 * is director. Without years, an entry-level label ("Entry level", "Sin
 * experiencia") is entry. Otherwise the level is left to the title
 * classifier.
 */
export function fantasticSeniority(
  job: Pick<FantasticJob, 'ai_experience_level' | 'seniority'>,
): { seniority?: Seniority; minYears?: number } {
  const experience =
    typeof job.ai_experience_level === 'string'
      ? EXPERIENCE_LEVELS[job.ai_experience_level.trim()]
      : undefined;
  const board = normalizeLabel(job.seniority);
  const boardLevel = BOARD_LEVELS[board];
  if (boardLevel) {
    return { seniority: boardLevel, minYears: experience?.minYears };
  }
  if (experience) {
    return { seniority: experience.seniority, minYears: experience.minYears };
  }
  return BOARD_ENTRY_LEVELS.has(board) ? { seniority: 'entry' } : {};
}

/**
 * Fantastic.jobs provider (paid API, `FANTASTICJOBS_API_KEY`): jobs from
 * company career sites (`/v1/active-ats`, 58 ATS) and job boards
 * (`/v1/active-jb`: LinkedIn, Wellfound, Y Combinator).
 *
 * Built but switched off: the registry factory registers it only when
 * `JOBS_FANTASTIC_ENABLED=true` and the key is set. Every request spends a
 * metered quota, so `publicBoard` is false (the anonymous `/jobs` search
 * never calls it) and fetches stay fresh {@link queryLogTtlMs} long.
 *
 * `search` calls both endpoints with `time_frame=7d`, `title` = the query
 * text, `location` = the English name of the query's country (no
 * `location` without one), `limit` (`FANTASTIC_JOBS_LIMIT`, default
 * {@link DEFAULT_FANTASTIC_JOBS_LIMIT}) and `description_format=text`, then
 * merges them career sites first, dropping a job seen twice (same id or
 * URL) and a job-board copy flagged `ats_duplicate` whose career-site
 * posting (same organization and title) is in the results. A failure of
 * either endpoint fails the search, so the query log never keeps half a
 * result. `getJob` always returns null.
 *
 * The display terms are not published, so the jobs are not syndicated and
 * no attribution is shown (the job URL is the employer's or the board's).
 *
 * @remarks
 * Environment variables:
 * - `FANTASTICJOBS_API_KEY`: the API key (required)
 * - `FANTASTIC_JOBS_API_BASE_URL`: API origin (default
 *   https://data.fantastic.jobs)
 * - `FANTASTIC_JOBS_LIMIT`: jobs per endpoint, 1..1000
 * - `FANTASTIC_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `FANTASTIC_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_FANTASTIC_QUERY_TTL_MS})
 */
@Injectable()
export class FantasticJobsProvider implements JobProvider {
  readonly source = FANTASTIC_SOURCE;
  readonly syndicationAllowed = false;
  readonly publicBoard = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs: number;

  private readonly logger = new LoggerService(FantasticJobsProvider.name);
  private readonly httpClient: AxiosInstance;
  private readonly spacer: RequestSpacer;
  private readonly apiKey: string;
  private readonly limit: number;

  constructor() {
    this.apiKey = process.env.FANTASTICJOBS_API_KEY?.trim() ?? '';
    this.spacer = new RequestSpacer(
      FANTASTIC_SOURCE,
      readNonNegativeInt(
        process.env.FANTASTIC_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    );
    const ttl = readNonNegativeInt(
      process.env.FANTASTIC_QUERY_TTL_MS,
      DEFAULT_FANTASTIC_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_FANTASTIC_QUERY_TTL_MS;
    const limit = readNonNegativeInt(
      process.env.FANTASTIC_JOBS_LIMIT,
      DEFAULT_FANTASTIC_JOBS_LIMIT,
    );
    this.limit =
      limit >= 1 && limit <= MAX_LIMIT ? limit : DEFAULT_FANTASTIC_JOBS_LIMIT;

    this.httpClient = axios.create({
      baseURL:
        process.env.FANTASTIC_JOBS_API_BASE_URL?.trim() || DEFAULT_BASE_URL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
  }

  /**
   * Search both endpoints for jobs posted in the last seven days.
   *
   * @param query - Query text (searched in titles); `filters.country` (ISO
   *   code) narrows it to that country by its English name
   * @param options - Abort signal and deadline
   * @returns Career-site jobs, then job-board jobs, without duplicates
   * @throws JobProviderError when the key is missing (`not_configured`),
   *   either endpoint fails after the retry, the request queue refuses a
   *   call, or a response is not a list
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    this.assertConfigured();
    const params: Record<string, string> = {
      time_frame: TIME_FRAME,
      title: query.query.trim(),
      limit: String(this.limit),
      description_format: 'text',
    };
    const country = query.filters?.country;
    if (isCountryCode(country)) {
      params.location = countryName(country);
    }

    const [ats, jb] = await Promise.all([
      this.requestWithRetry(FANTASTIC_ATS_PATH, params, options),
      this.requestWithRetry(FANTASTIC_JB_PATH, params, options),
    ]);
    return mergeEndpoints(this.toJobs(ats), this.toJobs(jb))
      .map((job) => this.normalizeJob(job))
      .filter((listing): listing is JobListing => listing !== null);
  }

  /** No single-job lookup (it would spend quota): always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn(
        'FANTASTICJOBS_API_KEY is not set: Fantastic.jobs calls are disabled',
      );
      throw new JobProviderError(
        FANTASTIC_SOURCE,
        'not_configured',
        'FANTASTICJOBS_API_KEY is not set',
      );
    }
  }

  /**
   * GET one endpoint, retrying once after a network error, a timeout or a
   * 5xx. A 4xx fails fast (a 429 also pauses the request queue). Every
   * attempt waits for its turn in the shared {@link RequestSpacer}. Once
   * `signal` is aborted no further attempt is made.
   */
  private async requestWithRetry(
    path: string,
    params: Record<string, string>,
    { signal, deadline }: ProviderCallOptions,
  ): Promise<unknown> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await this.spacer.acquire({ signal, deadline });
      if (signal?.aborted) {
        break;
      }
      try {
        const { data } = await this.httpClient.get<unknown>(path, {
          params,
          signal,
          headers: { Authorization: `Bearer ${this.apiKey}` },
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
        this.logger.warn(
          `Fantastic.jobs ${path} request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}: ${this.describeFailure(error)}), retrying in ${RETRY_DELAY_MS}ms...`,
        );
        await this.delay(RETRY_DELAY_MS, signal);
        if (signal?.aborted) {
          break;
        }
      }
    }

    if (signal?.aborted) {
      throw new JobProviderError(
        FANTASTIC_SOURCE,
        'timeout',
        'Fantastic.jobs request was aborted',
        { cause: lastError },
      );
    }
    throw this.toProviderError(path, lastError);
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
  private toProviderError(path: string, error: unknown): JobProviderError {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;

      if (status === 401 || status === 403) {
        const message = `Fantastic.jobs refused the API key on ${path} (HTTP ${status})`;
        this.logger.warn(message);
        return new JobProviderError(
          FANTASTIC_SOURCE,
          'not_configured',
          message,
          {
            status,
            cause: error,
          },
        );
      }

      if (status === 429) {
        const pauseMs = retryAfterMs(error.response?.headers?.['retry-after']);
        this.spacer.pauseUntil(Date.now() + pauseMs);
        this.logger.warn(
          `Fantastic.jobs rate limit exceeded (HTTP 429); requests paused for ${pauseMs}ms`,
        );
        return new JobProviderError(
          FANTASTIC_SOURCE,
          'rate_limited',
          'Fantastic.jobs rate limit exceeded (HTTP 429)',
          { status, cause: error },
        );
      }

      if (
        status === undefined &&
        (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
      ) {
        this.logger.warn(`Fantastic.jobs ${path} request timed out`);
        return new JobProviderError(
          FANTASTIC_SOURCE,
          'timeout',
          'Fantastic.jobs request timed out',
          { cause: error },
        );
      }

      const message = `Fantastic.jobs ${path} error: HTTP ${status ?? 'unknown'}: ${error.message}`;
      this.logger.warn(message);
      return new JobProviderError(FANTASTIC_SOURCE, 'http', message, {
        status,
        cause: error,
      });
    }

    const reason = error instanceof Error ? error.message : 'unknown error';
    const message = `Fantastic.jobs ${path} error: ${reason}`;
    this.logger.warn(message);
    return new JobProviderError(FANTASTIC_SOURCE, 'http', message, {
      cause: error,
    });
  }

  /**
   * The jobs of one response (objects only).
   *
   * @throws JobProviderError (`invalid_response`) when it is not an array
   */
  private toJobs(data: unknown): FantasticJob[] {
    if (!Array.isArray(data)) {
      this.logger.warn('Fantastic.jobs returned unexpected response structure');
      throw new JobProviderError(
        FANTASTIC_SOURCE,
        'invalid_response',
        'Fantastic.jobs returned unexpected response structure',
      );
    }
    return (data as unknown[]).filter(
      (job): job is FantasticJob => !!job && typeof job === 'object',
    );
  }

  /** One job as a listing, or null without an id or an http(s) URL. */
  private normalizeJob(job: FantasticJob): JobListing | null {
    const id = jobId(job.id);
    const url = httpUrlOrEmpty(job.url);
    if (!id || !url) {
      this.logger.debug(
        `Fantastic.jobs job without an id or a URL skipped: ${String(job.id)}`,
      );
      return null;
    }

    const arrangement = fantasticArrangement(job);
    const { seniority, minYears } = fantasticSeniority(job);
    const unit =
      typeof job.ai_salary_unit_text === 'string'
        ? SALARY_UNIT_TO_ANNUAL[job.ai_salary_unit_text.trim().toUpperCase()]
        : undefined;

    const listing: JobListing = {
      id,
      title: stringOr(job.title, '').trim() || 'Untitled Position',
      company: stringOr(job.organization, '').trim() || 'Unknown Company',
      description: capDescription(
        stringOr(job.description_text, '').trim() ||
          htmlToText(stringOr(job.description_html, '')) ||
          'No description available.',
      ),
      url,
      location: '',
      employmentType: employmentType(job),
      salaryMin: annualize(
        job.ai_salary_min_value ?? job.ai_salary_value,
        unit,
      ),
      salaryMax: annualize(
        job.ai_salary_max_value ?? job.ai_salary_value,
        unit,
      ),
      salaryCurrency: stringOr(job.ai_salary_currency, '').trim() || undefined,
      postedDate: parseDate(job.date_posted) ?? new Date(Number.NaN),
      expiresAt: parseDate(job.date_valid_through),
      seniority,
      minYearsExperience: minYears,
      source: FANTASTIC_SOURCE,
    };

    if (arrangement === 'remote') {
      const reach = fantasticReach(job);
      listing.isRemote = true;
      listing.remoteScope = reach.remoteScope;
      listing.locationRestrictions = reach.locationRestrictions;
      listing.location = reach.location;
      return listing;
    }

    const place = officeLocationText(job);
    listing.location = arrangement === 'hybrid' ? `Hybrid: ${place}` : place;
    if (arrangement) {
      listing.isRemote = false;
    }
    const [firstCountry] = stringArray(job.countries_derived);
    const country = firstCountry ? countryCodeFromName(firstCountry) : null;
    if (country) {
      listing.country = country;
    }
    return listing;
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

/**
 * Career-site jobs, then job-board jobs, without a job seen twice (same id
 * or URL) and without a job-board copy flagged `ats_duplicate` whose
 * career-site posting (same organization and title, case and punctuation
 * ignored) is among the career-site jobs.
 */
export function mergeEndpoints(
  ats: FantasticJob[],
  jb: FantasticJob[],
): FantasticJob[] {
  const seen = new Set<string>();
  const atsPostings = new Set(
    ats.map(organizationTitleKey).filter((key) => key !== ''),
  );
  const merged: FantasticJob[] = [];
  const keep = (job: FantasticJob): void => {
    const keys = [
      `id:${String(job.id)}`,
      `url:${stringOr(job.url, '').trim()}`,
    ];
    if (keys.some((key) => seen.has(key))) {
      return;
    }
    keys.forEach((key) => seen.add(key));
    merged.push(job);
  };
  ats.forEach(keep);
  for (const job of jb) {
    const key = organizationTitleKey(job);
    if (job.ats_duplicate === true && key !== '' && atsPostings.has(key)) {
      continue;
    }
    keep(job);
  }
  return merged;
}

/** `organization||title`, lowercased, punctuation as spaces; '' when either is missing. */
function organizationTitleKey(job: FantasticJob): string {
  const organization = comparable(job.organization);
  const title = comparable(job.title);
  return organization && title ? `${organization}||${title}` : '';
}

function comparable(value: unknown): string {
  return typeof value === 'string'
    ? value
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
        .trim()
    : '';
}

/**
 * The office location line: the first `locations_derived` entry, "+N" when
 * there are more ("Córdoba, Cordoba, Argentina +1"); else the first country.
 */
function officeLocationText(job: FantasticJob): string {
  const places = [...new Set(stringArray(job.locations_derived))];
  if (places.length > 0) {
    return places.length === 1
      ? places[0]
      : `${places[0]} +${places.length - 1}`;
  }
  return stringArray(job.countries_derived)[0] ?? '';
}

/**
 * "Remote: A, B, C" for up to {@link MAX_NAMED_COUNTRIES} names, else the
 * first two and how many more ("Remote: A, B +3").
 */
function remoteLocationText(names: string[]): string {
  if (names.length <= MAX_NAMED_COUNTRIES) {
    return `Remote: ${names.join(', ')}`;
  }
  return `Remote: ${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

/**
 * The first known type of `ai_employment_type` (FULL_TIME FULLTIME,
 * PART_TIME PARTTIME, CONTRACTOR and TEMPORARY CONTRACTOR, INTERN INTERN),
 * else of `employment_type` ("Full time", "Contract", "Internship").
 */
function employmentType(job: FantasticJob): string | undefined {
  for (const labels of [job.ai_employment_type, job.employment_type]) {
    for (const label of stringArray(labels)) {
      const type = EMPLOYMENT_TYPES[normalizeLabel(label)];
      if (type) {
        return type;
      }
    }
  }
  return undefined;
}

/**
 * A date-time as a Date. The API sends ISO 8601 without an offset
 * ("2026-10-08T13:42:19.532"), read as UTC; one with an offset is read as
 * is. Undefined when missing or unreadable.
 */
function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const text = value.trim();
  const withoutOffset =
    /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(text);
  const date = new Date(
    withoutOffset
      ? `${text.replace(' ', 'T')}${text.length === 10 ? 'T00:00:00' : ''}Z`
      : text,
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** A job id (a positive integer, or digits) as a string; null otherwise. */
function jobId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  return typeof value === 'string' && /^\d+$/.test(value.trim())
    ? value.trim()
    : null;
}

/** A label lowercased, accents removed, letters only ("Full-time" = "fulltime"). */
function normalizeLabel(value: unknown): string {
  return typeof value === 'string'
    ? value
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '')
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

/**
 * An amount times the unit multiplier, rounded; undefined when it is not a
 * finite number or the unit is unknown.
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

/**
 * Cap the description at {@link FANTASTIC_MAX_DESCRIPTION_LENGTH}
 * characters, including the trailing ellipsis when it is cut.
 */
function capDescription(description: string): string {
  if (description.length <= FANTASTIC_MAX_DESCRIPTION_LENGTH) {
    return description;
  }
  return (
    description.substring(0, FANTASTIC_MAX_DESCRIPTION_LENGTH - 1).trimEnd() +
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
