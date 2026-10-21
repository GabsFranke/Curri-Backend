/**
 * Deprecated on 2026-10-14: Fantastic.jobs is a 7-day trial, metered and
 * paid after that.
 *
 * It is still built, and `createProviderRegistry` only describes it (it is
 * never searched), so the postings it stored keep their terms
 * (`syndicationAllowed: false`). To re-enable it, register it in
 * `createProviderRegistry` instead of describing it, when
 * `FANTASTICJOBS_API_KEY` is set. See `README.md` in this folder.
 */
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderSearchFilter,
} from '../../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../../types/job.types';
import { Seniority } from '../../../types/job-search.types';
import {
  countryCodeFromName,
  countryName,
  isCountryCode,
} from '../../countries/countries.util';
import { regionCountryCodes } from '../../countries/regions';
import { JobProviderError } from '../../errors/job-errors';
import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  normalizeLabel,
  numericJobId,
  remoteLocationText,
  stringArray,
  stringOr,
} from '../../postings/listing-normalizers';
import { htmlToText } from '../html-text.util';
import {
  ProviderHttpClient,
  readNonNegativeInt,
} from '../http/provider-http-client';
import { httpUrlOrEmpty } from '../safe-url.util';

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
export const FANTASTIC_MAX_DESCRIPTION_LENGTH = MAX_LISTING_DESCRIPTION_LENGTH;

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

/**
 * Default minimum gap between request starts (the API allows 600 requests a
 * minute). A 429 pauses every request for its `Retry-After` (default 60 s).
 * Override with `FANTASTIC_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 500;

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
  year: 1,
  month: 12,
  week: 52,
  day: 260,
  hour: 2080,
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
    location: remoteLocationText(
      'restricted',
      restrictions,
      regions.length > 0 ? [...new Set([...regions, ...countryNames])] : [],
    ),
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
 * Deprecated (see the note at the top of this file): the registry factory
 * only describes it. Every request spends a metered quota, so
 * `publicBoard` is false (the anonymous `/jobs` search never calls it) and
 * fetches stay fresh {@link queryLogTtlMs} long.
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
  readonly metered = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs: number;

  private readonly logger = new LoggerService(FantasticJobsProvider.name);
  private readonly http: ProviderHttpClient;
  private readonly apiKey: string;
  private readonly limit: number;

  constructor() {
    this.apiKey = process.env.FANTASTICJOBS_API_KEY?.trim() ?? '';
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

    this.http = new ProviderHttpClient({
      source: FANTASTIC_SOURCE,
      label: 'Fantastic.jobs',
      baseURL:
        process.env.FANTASTIC_JOBS_API_BASE_URL?.trim() || DEFAULT_BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.FANTASTIC_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      requestHeaders: () => ({ Authorization: `Bearer ${this.apiKey}` }),
      // A refused key (401) or plan (403) is configuration, not an outage.
      refusalStatuses: [401, 403],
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
      this.http.get<unknown>(FANTASTIC_ATS_PATH, params, options),
      this.http.get<unknown>(FANTASTIC_JB_PATH, params, options),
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
    const id = numericJobId(job.id);
    const url = httpUrlOrEmpty(job.url);
    if (!id || !url) {
      this.logger.debug(
        `Fantastic.jobs job without an id or a URL skipped: ${String(job.id)}`,
      );
      return null;
    }

    const arrangement = fantasticArrangement(job);
    const { seniority, minYears } = fantasticSeniority(job);
    const salary = annualizeSalary(
      job.ai_salary_min_value ?? job.ai_salary_value,
      job.ai_salary_max_value ?? job.ai_salary_value,
      job.ai_salary_unit_text,
      SALARY_UNIT_TO_ANNUAL,
    );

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
      salaryMin: salary.min,
      salaryMax: salary.max,
      salaryPeriod: salary.period,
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
 * The first known type of `ai_employment_type` (FULL_TIME FULLTIME,
 * PART_TIME PARTTIME, CONTRACTOR and TEMPORARY CONTRACTOR, INTERN INTERN),
 * else of `employment_type` ("Full time", "Contract", "Internship").
 */
function employmentType(job: FantasticJob): string | undefined {
  return (
    firstKnownLabel(stringArray(job.ai_employment_type), EMPLOYMENT_TYPES) ??
    firstKnownLabel(stringArray(job.employment_type), EMPLOYMENT_TYPES)
  );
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
