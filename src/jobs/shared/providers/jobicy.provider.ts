import axios, { AxiosInstance } from 'axios';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderSearchFilter,
  SearchPlanContext,
} from '../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../types/job.types';
import { SENIORITIES, Seniority } from '../../types/job-search.types';
import {
  countryCodeFromName,
  countryName,
  isCountryCode,
} from '../countries/countries.util';
import { isOpenToCountry } from '../countries/eligibility.util';
import { RegionId, regionCountryCodes, regionOf } from '../countries/regions';
import { JobProviderError } from '../errors/job-errors';
import { htmlToText } from './html-text.util';
import { RequestSpacer, retryAfterMs } from './request-spacer';
import { httpUrlOrEmpty } from './safe-url.util';
import { titleMatchesQuery } from './title-relevance.util';

/**
 * Top level of `GET /api/v2/remote-jobs`.
 *
 * @see https://jobicy.com/jobs-rss-feed
 */
interface JobicySearchResponse {
  jobCount?: number;
  jobs?: unknown;
}

/** One job of a search response; every field is read defensively. */
interface JobicyJob {
  id?: unknown;
  url?: unknown;
  jobTitle?: unknown;
  companyName?: unknown;
  jobType?: unknown;
  jobGeo?: unknown;
  jobLevel?: unknown;
  jobExcerpt?: unknown;
  jobDescription?: unknown;
  pubDate?: unknown;
  salaryMin?: unknown;
  salaryMax?: unknown;
  salaryCurrency?: unknown;
  salaryPeriod?: unknown;
}

/** Who may apply to a Jobicy job, read from its `jobGeo`. */
export interface JobicyReach {
  remoteScope: RemoteScope;
  /** ISO codes, sorted; regions expanded to their countries. */
  locationRestrictions: string[];
  /** The listing's location line. */
  location: string;
  /** `jobGeo` parts that name neither a region nor a country. */
  unknownParts: string[];
}

/** Source id of every listing this provider returns. */
export const JOBICY_SOURCE = 'jobicy';

/** Name the Jobicy terms require crediting next to its jobs. */
export const JOBICY_ATTRIBUTION_NAME = 'Jobicy';

/** Full descriptions are kept, capped at this many characters. */
export const JOBICY_MAX_DESCRIPTION_LENGTH = 12000;

/** Jobs asked for in the one request of a search (first page only). */
export const JOBICY_PAGE_SIZE = 50;

/**
 * Query-log freshness when `JOBICY_QUERY_TTL_MS` is unset or invalid.
 * Jobicy asks that sync passes start at most once an hour and says a few a
 * day are enough.
 */
export const DEFAULT_JOBICY_QUERY_TTL_MS = 3 * 60 * 60 * 1000;

/**
 * Jobicy's `geo` locations (`GET /api/v2/remote-jobs?get=locations`, read
 * on 2026-10-09): the name Jobicy also writes in a job's `jobGeo`, and the
 * slug. `Anywhere` and the regions (APAC, EMEA, LATAM, Europe) are listed
 * with the countries.
 */
export const JOBICY_LOCATIONS: ReadonlyArray<
  readonly [name: string, slug: string]
> = [
  ['Anywhere', 'anywhere'],
  ['APAC', 'apac'],
  ['EMEA', 'emea'],
  ['LATAM', 'latam'],
  ['Argentina', 'argentina'],
  ['Australia', 'australia'],
  ['Austria', 'austria'],
  ['Belgium', 'belgium'],
  ['Brazil', 'brazil'],
  ['Bulgaria', 'bulgaria'],
  ['Canada', 'canada'],
  ['China', 'china'],
  ['Costa Rica', 'costa-rica'],
  ['Croatia', 'croatia'],
  ['Cyprus', 'cyprus'],
  ['Czechia', 'czechia'],
  ['Denmark', 'denmark'],
  ['Estonia', 'estonia'],
  ['Europe', 'europe'],
  ['Finland', 'finland'],
  ['France', 'france'],
  ['Germany', 'germany'],
  ['Greece', 'greece'],
  ['Hong Kong', 'hong-kong'],
  ['Hungary', 'hungary'],
  ['Ireland', 'ireland'],
  ['Israel', 'israel'],
  ['Italy', 'italy'],
  ['Japan', 'japan'],
  ['Latvia', 'latvia'],
  ['Lithuania', 'lithuania'],
  ['Malaysia', 'malaysia'],
  ['Mexico', 'mexico'],
  ['Netherlands', 'netherlands'],
  ['New Zealand', 'new-zealand'],
  ['Norway', 'norway'],
  ['Philippines', 'philippines'],
  ['Poland', 'poland'],
  ['Portugal', 'portugal'],
  ['Romania', 'romania'],
  ['Serbia', 'serbia'],
  ['Singapore', 'singapore'],
  ['Slovakia', 'slovakia'],
  ['Slovenia', 'slovenia'],
  ['South Korea', 'south-korea'],
  ['Spain', 'spain'],
  ['Sweden', 'sweden'],
  ['Switzerland', 'switzerland'],
  ['Thailand', 'thailand'],
  ['Türkiye', 'turkiye'],
  ['UAE', 'united-arab-emirates'],
  ['UK', 'uk'],
  ['Ukraine', 'ukraine'],
  ['USA', 'usa'],
  ['Vietnam', 'vietnam'],
];

/** The `geo` slug of each region, searched for a country without a slug. */
const REGION_GEO_SLUGS: Readonly<Record<RegionId, string>> = {
  latam: 'latam',
  europe: 'europe',
  emea: 'emea',
  apac: 'apac',
};

/** The `jobGeo` part (any case) that opens a job to everyone. */
const ANYWHERE = 'anywhere';

const DEFAULT_BASE_URL = 'https://jobicy.com';
const SEARCH_PATH = '/api/v2/remote-jobs';

/** One retry, one second after the failed attempt. */
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 1000;
// Per-attempt HTTP timeout.
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Default minimum gap between request starts. Jobicy publishes no rate
 * limit but asks to avoid excessive requests and documents 429, so a
 * search's queries are spaced out, and a 429 pauses every request for its
 * `Retry-After` (default 60 s). Override the gap with
 * `JOBICY_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

/**
 * How long a response is reused for the same `geo` and `tag`: Locations
 * that share a region slug (Chile, Peru and Uruguay all search `latam`)
 * get one request, filtered per country.
 */
export const JOBICY_RESPONSE_REUSE_MS = 10 * 60 * 1000;

/** Most responses kept for reuse. */
const MAX_REUSED_RESPONSES = 200;

/**
 * How long a shared request (see {@link JOBICY_RESPONSE_REUSE_MS}) may
 * take, queueing and retry included, before it is aborted: longer than the
 * default 60 s pause after a 429 plus one request. It does not
 * follow the deadline or abort signal of the call that started it: each
 * caller stops waiting at its own.
 */
export const JOBICY_SHARED_REQUEST_TIMEOUT_MS = 90_000;

const USER_AGENT = 'Curri-JobSearch/1.0 (server-side job search for Curri)';

/** Host of the Jobicy job pages. */
const JOBICY_HOST = 'jobicy.com';

/** Employment types by normalized `jobType` label; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  internship: 'INTERN',
};

/** Jobicy `jobLevel` labels by normalized label ("Any" is not a level). */
const SENIORITY_LEVELS: Record<string, Seniority> = {
  entry: 'entry',
  entrylevel: 'entry',
  junior: 'entry',
  mid: 'mid',
  midlevel: 'mid',
  midweight: 'mid',
  senior: 'senior',
  lead: 'lead',
  manager: 'lead',
  director: 'director',
  executive: 'director',
};

/**
 * Multipliers that turn a per-period salary into an annual amount.
 * Hourly assumes 2080 working hours (52 weeks of 40 hours), daily 260 days.
 */
const SALARY_PERIOD_TO_ANNUAL: Record<string, number> = {
  yearly: 1,
  annual: 1,
  annually: 1,
  monthly: 12,
  weekly: 52,
  daily: 260,
  hourly: 2080,
};

/** Location restriction lists shown in full up to this many names. */
const MAX_NAMED_LOCATIONS = 3;

/** Most distinct unknown `jobGeo` parts logged; later ones are only dropped. */
const MAX_LOGGED_UNKNOWN_LOCATIONS = 1000;

let geoSlugsByCountry: Map<string, string> | undefined;

/**
 * ISO code to `geo` slug for every country in {@link JOBICY_LOCATIONS}
 * (built once from the location names).
 */
function countryGeoSlugs(): Map<string, string> {
  if (!geoSlugsByCountry) {
    geoSlugsByCountry = new Map();
    for (const [name, slug] of JOBICY_LOCATIONS) {
      const code = countryCodeFromName(name);
      if (code) {
        geoSlugsByCountry.set(code, slug);
      }
    }
  }
  return geoSlugsByCountry;
}

/**
 * The `geo` slug to search jobs open to candidates in a country: the
 * country's own Jobicy location when there is one, else the region that
 * contains it (LATAM, Europe, EMEA, APAC, most specific first); null when
 * neither exists (for example Greenland), so the country is not searched.
 */
export function jobicyGeoSlug(code: string): string | null {
  const own = countryGeoSlugs().get(code);
  if (own) {
    return own;
  }
  const region = regionOf(code);
  return region ? REGION_GEO_SLUGS[region] : null;
}

/**
 * Who may apply to a job, from its `jobGeo` text ("LATAM,  Canada,  USA",
 * "Anywhere", "Mexico"): split on commas. `Anywhere`, alone or with other
 * parts, means worldwide. A region (LATAM, EMEA, APAC, Europe) expands to
 * its countries (see `countries/regions.ts`); a country name maps to its
 * code ("UK" GB, "USA" US); other parts are ignored. Restricted when any
 * code results, unknown when none does.
 *
 * The location line follows the Himalayas format ("Remote, worldwide";
 * "Remote: Argentina, Brazil, Mexico", English names, alphabetical; past
 * three names "Remote: A, B +N"), but when a region is listed it shows
 * every region and country Jobicy named, in Jobicy's words and order
 * ("Remote: APAC, EMEA, LATAM, Canada, USA"): they are few and short,
 * unlike the dozens of countries the regions stand for.
 */
export function jobicyReach(jobGeo: unknown): JobicyReach {
  const parts =
    typeof jobGeo === 'string'
      ? jobGeo
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part !== '')
      : [];
  if (parts.some((part) => part.toLowerCase() === ANYWHERE)) {
    return {
      remoteScope: 'worldwide',
      locationRestrictions: [],
      location: 'Remote, worldwide',
      unknownParts: [],
    };
  }

  const codes = new Set<string>();
  const known = new Map<string, string>();
  const unknownParts: string[] = [];
  let regionListed = false;
  for (const part of parts) {
    const region = regionCountryCodes(part);
    const code = region ? null : countryCodeFromName(part);
    if (region) {
      regionListed = true;
      region.forEach((regionCode) => codes.add(regionCode));
    } else if (code) {
      codes.add(code);
    } else {
      unknownParts.push(part);
      continue;
    }
    if (!known.has(part.toLowerCase())) {
      known.set(part.toLowerCase(), part);
    }
  }

  const restrictions = [...codes].sort();
  if (restrictions.length === 0) {
    return {
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: 'Remote',
      unknownParts,
    };
  }
  return {
    remoteScope: 'restricted',
    locationRestrictions: restrictions,
    location: regionListed
      ? `Remote: ${[...known.values()].join(', ')}`
      : remoteLocationText(
          restrictions
            .map(countryName)
            .sort((a, b) => a.localeCompare(b, 'en')),
        ),
    unknownParts,
  };
}

/**
 * The most junior known level of a Jobicy `jobLevel` ("Senior",
 * "Midweight", "Entry-Level, Junior"); undefined for "Any" or an unknown
 * label (the title classifier decides at upsert).
 */
export function jobicySeniority(jobLevel: unknown): Seniority | undefined {
  const ranks = (typeof jobLevel === 'string' ? jobLevel.split(',') : [])
    .map((label) => SENIORITY_LEVELS[normalizeLabel(label)])
    .filter((level): level is Seniority => level !== undefined)
    .map((level) => SENIORITIES.indexOf(level));
  return ranks.length > 0 ? SENIORITIES[Math.min(...ranks)] : undefined;
}

/**
 * A job's `pubDate` as a Date. Jobicy sends ISO 8601 with a UTC offset
 * ("2026-10-09T06:19:14+00:00"), read as is; a date-time without an offset
 * is read as UTC, the time zone Jobicy orders jobs in. Missing or
 * unreadable: an invalid Date (stored as no date).
 */
export function jobicyPubDate(value: unknown): Date {
  if (typeof value !== 'string' || value.trim() === '') {
    return new Date(Number.NaN);
  }
  const text = value.trim();
  const withoutOffset =
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text);
  return new Date(withoutOffset ? `${text.replace(' ', 'T')}Z` : text);
}

/**
 * Jobicy remote job board provider (free public API, no key).
 *
 * `search` calls `GET /api/v2/remote-jobs` with `count` 50, `tag` = the
 * query text and, when the query has a country, `geo` = its Jobicy
 * location ({@link jobicyGeoSlug}: the country's slug, else its region's).
 * A country neither has is not searched at all (an empty result, no
 * request), never searched without `geo`. A query without a country (the
 * public board) sends no `geo`. Only the first page is read. A response
 * (or a request in flight) is reused {@link JOBICY_RESPONSE_REUSE_MS} long
 * for the same `geo` and `tag`, then filtered per country: jobs restricted
 * to countries other than the Location's are dropped (a region search
 * returns them), and the rest pass the {@link titleMatchesQuery} relevance
 * guard. Every job is remote, so `filters.remote` is not a supported search
 * filter. `getJob` always returns null: the public detail page reads the
 * stored posting.
 *
 * Who may apply comes from `jobGeo` ({@link jobicyReach}). The terms ask
 * that Jobicy is clearly credited with a direct link to the source and that
 * apply buttons lead to the job URL in the feed: listings link to the
 * Jobicy job page, with {@link attributionName} set. Jobicy allows use in
 * one's own product but not presenting its jobs as one's own, hence
 * `syndicationAllowed: false`. It asks for sync passes at most hourly,
 * hence the long {@link queryLogTtlMs}.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `JOBICY_API_BASE_URL`: API origin (default https://jobicy.com)
 * - `JOBICY_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `JOBICY_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_JOBICY_QUERY_TTL_MS})
 */
@Injectable()
export class JobicyProvider implements JobProvider {
  readonly source = JOBICY_SOURCE;
  readonly attributionName = JOBICY_ATTRIBUTION_NAME;
  readonly syndicationAllowed = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs: number;

  private readonly logger = new LoggerService(JobicyProvider.name);
  private readonly httpClient: AxiosInstance;
  private readonly spacer: RequestSpacer;
  /** Hosts a job page URL may have: jobicy.com and the API host. */
  private readonly jobPageHosts: string[];
  /** Unknown `jobGeo` parts already logged. */
  private readonly loggedUnknownLocations = new Set<string>();
  /**
   * Responses by `geo|tag`, reused until `reuseUntil` (Infinity while the
   * request is in flight). Failures are not kept.
   */
  private readonly responses = new Map<
    string,
    { listings: Promise<JobListing[]>; reuseUntil: number }
  >();

  constructor() {
    this.spacer = new RequestSpacer(
      JOBICY_SOURCE,
      readNonNegativeInt(
        process.env.JOBICY_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    );
    const ttl = readNonNegativeInt(
      process.env.JOBICY_QUERY_TTL_MS,
      DEFAULT_JOBICY_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_JOBICY_QUERY_TTL_MS;

    const baseURL = process.env.JOBICY_API_BASE_URL?.trim() || DEFAULT_BASE_URL;
    this.jobPageHosts = [JOBICY_HOST, hostOf(baseURL)].filter(
      (host): host is string => !!host,
    );
    this.httpClient = axios.create({
      baseURL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
  }

  /**
   * Search remote jobs via the Jobicy API.
   *
   * @param query - Query text; `filters.country` (ISO code) narrows it to
   *   jobs open to candidates in that country (or its region), worldwide
   *   ones included
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings whose title matches the query; empty,
   *   without a request, for a country Jobicy has no location for
   * @throws JobProviderError when the API fails after the retry, the
   *   request queue refuses the call, or the response has an unexpected
   *   shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    const params: Record<string, string> = { count: String(JOBICY_PAGE_SIZE) };
    const tag = query.query.trim();
    if (tag) {
      params.tag = tag;
    }
    const country = query.filters?.country;
    if (isCountryCode(country)) {
      const geo = jobicyGeoSlug(country);
      if (!geo) {
        this.logger.debug(
          `No Jobicy location covers ${country}: "${tag}" not searched`,
        );
        return [];
      }
      params.geo = geo;
    }

    const listings = await this.fetchListings(params, options);
    const relevant = listings.filter(
      (listing) =>
        (!isCountryCode(country) || isOpenToCountry(listing, country)) &&
        titleMatchesQuery(listing.title, query.query),
    );
    if (relevant.length < listings.length) {
      this.logger.debug(
        `Jobicy "${tag}" ${params.geo ?? ''}: ${listings.length - relevant.length} of ${listings.length} jobs dropped (not open to ${country ?? 'the country'}, or title unrelated to the query)`,
      );
    }
    // Reused responses are shared between callers: hand out copies.
    return relevant.map((listing) => ({ ...listing }));
  }

  /**
   * The listings of one request, reused for the same `geo` and `tag` while
   * in flight and {@link JOBICY_RESPONSE_REUSE_MS} after it succeeded. The
   * request has its own abort signal and deadline
   * ({@link JOBICY_SHARED_REQUEST_TIMEOUT_MS}); each caller waits for it
   * until its own signal aborts or deadline passes ({@link forCaller}).
   */
  private fetchListings(
    params: Record<string, string>,
    options: ProviderCallOptions,
  ): Promise<JobListing[]> {
    const key = `${params.geo ?? ''}|${(params.tag ?? '').toLowerCase().replace(/\s+/g, ' ')}`;
    const now = Date.now();
    const reused = this.responses.get(key);
    if (reused && reused.reuseUntil > now) {
      return this.forCaller(reused.listings, options);
    }
    this.pruneResponses(now);

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      JOBICY_SHARED_REQUEST_TIMEOUT_MS,
    );
    const listings = this.requestWithRetry(params, {
      signal: controller.signal,
      deadline: now + JOBICY_SHARED_REQUEST_TIMEOUT_MS,
    })
      .then((response) => this.transformResponse(response))
      .finally(() => clearTimeout(timer));
    const entry = { listings, reuseUntil: Infinity };
    this.responses.set(key, entry);
    listings.then(
      () => {
        entry.reuseUntil = Date.now() + JOBICY_RESPONSE_REUSE_MS;
      },
      () => {
        if (this.responses.get(key) === entry) {
          this.responses.delete(key);
        }
      },
    );
    return this.forCaller(listings, options);
  }

  /**
   * A shared request as one caller sees it: its result, or a `timeout`
   * error as soon as the caller's signal aborts or its deadline passes.
   * The request itself goes on, for the other callers and for reuse.
   */
  private forCaller<T>(
    shared: Promise<T>,
    { signal, deadline }: ProviderCallOptions,
  ): Promise<T> {
    if (!signal && deadline === undefined) {
      return shared;
    }
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      const stop = (reason: string): void => {
        cleanup();
        reject(
          new JobProviderError(
            JOBICY_SOURCE,
            'timeout',
            `Jobicy API request ${reason}`,
          ),
        );
      };
      const onAbort = (): void => stop('was aborted');
      if (signal?.aborted) {
        stop('was aborted');
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      if (deadline !== undefined) {
        timer = setTimeout(
          () => stop('did not answer before the deadline'),
          Math.max(0, deadline - Date.now()),
        );
      }
      shared.then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error: Error) => {
          cleanup();
          reject(error);
        },
      );
    });
  }

  /** Forgets expired responses, and the oldest past the size limit. */
  private pruneResponses(now: number): void {
    for (const [key, entry] of this.responses) {
      if (entry.reuseUntil <= now) {
        this.responses.delete(key);
      }
    }
    for (const key of this.responses.keys()) {
      if (this.responses.size < MAX_REUSED_RESPONSES) {
        break;
      }
      this.responses.delete(key);
    }
  }

  /**
   * Whether {@link search} would make a request: false for a country with
   * neither its own Jobicy location nor a region (it answers [] then).
   */
  canSearch(query: SearchQuery, context?: SearchPlanContext): boolean {
    void context;
    const country = query.filters?.country;
    return !isCountryCode(country) || jobicyGeoSlug(country) !== null;
  }

  /** Jobicy has no single-job endpoint: always null. */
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
  ): Promise<JobicySearchResponse> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await this.spacer.acquire({ signal, deadline });
      if (signal?.aborted) {
        break;
      }
      try {
        const { data } = await this.httpClient.get<JobicySearchResponse>(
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
          `Jobicy API request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}: ${this.describeFailure(error)}), retrying in ${RETRY_DELAY_MS}ms...`,
        );
        await this.delay(RETRY_DELAY_MS, signal);
        if (signal?.aborted) {
          break;
        }
      }
    }

    if (signal?.aborted) {
      throw new JobProviderError(
        JOBICY_SOURCE,
        'timeout',
        'Jobicy API request was aborted',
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
          `Jobicy API rate limit exceeded (HTTP 429); requests paused for ${pauseMs}ms`,
        );
        return new JobProviderError(
          JOBICY_SOURCE,
          'rate_limited',
          'Jobicy API rate limit exceeded (HTTP 429)',
          { status, cause: error },
        );
      }

      if (
        status === undefined &&
        (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
      ) {
        this.logger.warn(`Jobicy API request timed out: ${error.message}`);
        return new JobProviderError(
          JOBICY_SOURCE,
          'timeout',
          'Jobicy API request timed out',
          { cause: error },
        );
      }

      const message = `Jobicy API error: HTTP ${status ?? 'unknown'}: ${error.message}`;
      this.logger.warn(message);
      return new JobProviderError(JOBICY_SOURCE, 'http', message, {
        status,
        cause: error,
      });
    }

    const reason = error instanceof Error ? error.message : 'unknown error';
    const message = `Jobicy API error: ${reason}`;
    this.logger.warn(message);
    return new JobProviderError(JOBICY_SOURCE, 'http', message, {
      cause: error,
    });
  }

  /**
   * The response's jobs as listings, skipping jobs without an id or a
   * Jobicy job page URL.
   *
   * @throws JobProviderError (`invalid_response`) when `jobs` is not an array
   */
  private transformResponse(response: JobicySearchResponse): JobListing[] {
    const jobs = response?.jobs;
    if (!Array.isArray(jobs)) {
      this.logger.warn('Jobicy API returned unexpected response structure');
      throw new JobProviderError(
        JOBICY_SOURCE,
        'invalid_response',
        'Jobicy API returned unexpected response structure',
      );
    }

    const listings: JobListing[] = [];
    for (const job of jobs as unknown[]) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.normalizeJob(job as JobicyJob);
      if (listing) {
        listings.push(listing);
      }
    }
    return listings;
  }

  /**
   * One job as a listing, or null for a job without an id or whose URL is
   * not on jobicy.com (the terms require linking to the Jobicy job page).
   */
  private normalizeJob(job: JobicyJob): JobListing | null {
    const id = jobId(job.id);
    const url = httpUrlOrEmpty(job.url);
    const host = url ? hostOf(url) : undefined;
    if (!id || !host || !this.jobPageHosts.includes(host)) {
      this.logger.debug(
        `Jobicy job without an id or a Jobicy job page URL skipped: ${String(job.id)} ${String(job.url)}`,
      );
      return null;
    }

    const reach = jobicyReach(job.jobGeo);
    this.logUnknownLocations(reach.unknownParts);
    const multiplier =
      SALARY_PERIOD_TO_ANNUAL[normalizeLabel(job.salaryPeriod)];

    const listing: JobListing = {
      id,
      title: stringOr(job.jobTitle, '').trim() || 'Untitled Position',
      company: stringOr(job.companyName, '').trim() || 'Unknown Company',
      description: capDescription(
        htmlToText(stringOr(job.jobDescription, '')) ||
          htmlToText(stringOr(job.jobExcerpt, '')) ||
          'No description available.',
      ),
      url,
      location: reach.location,
      isRemote: true,
      employmentType: employmentType(job.jobType),
      salaryMin: annualize(job.salaryMin, multiplier),
      salaryMax: annualize(job.salaryMax, multiplier),
      salaryCurrency: stringOr(job.salaryCurrency, '').trim() || undefined,
      postedDate: jobicyPubDate(job.pubDate),
      locationRestrictions: reach.locationRestrictions,
      remoteScope: reach.remoteScope,
      seniority: jobicySeniority(job.jobLevel),
      source: JOBICY_SOURCE,
    };
    return listing;
  }

  /** Logs each unknown `jobGeo` part once (debug). */
  private logUnknownLocations(parts: string[]): void {
    for (const part of parts) {
      if (
        !this.loggedUnknownLocations.has(part) &&
        this.loggedUnknownLocations.size < MAX_LOGGED_UNKNOWN_LOCATIONS
      ) {
        this.loggedUnknownLocations.add(part);
        this.logger.debug(`Unknown Jobicy location ignored: "${part}"`);
      }
    }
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
 * "Remote: A, B, C" for up to {@link MAX_NAMED_LOCATIONS} names, else the
 * first two and how many more ("Remote: A, B +3").
 */
function remoteLocationText(names: string[]): string {
  if (names.length <= MAX_NAMED_LOCATIONS) {
    return `Remote: ${names.join(', ')}`;
  }
  return `Remote: ${names.slice(0, 2).join(', ')} +${names.length - 2}`;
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

/** The first known type of a `jobType` list ("Full-Time" FULLTIME). */
function employmentType(jobType: unknown): string | undefined {
  const labels = Array.isArray(jobType) ? (jobType as unknown[]) : [jobType];
  for (const label of labels) {
    const type = EMPLOYMENT_TYPES[normalizeLabel(label)];
    if (type) {
      return type;
    }
  }
  return undefined;
}

/** A label lowercased with everything but letters removed ("Full-Time" = "fulltime"). */
function normalizeLabel(value: unknown): string {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/[^a-z]/g, '')
    : '';
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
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

/**
 * Cap the description at {@link JOBICY_MAX_DESCRIPTION_LENGTH} characters,
 * including the trailing ellipsis when it is cut.
 */
function capDescription(description: string): string {
  if (description.length <= JOBICY_MAX_DESCRIPTION_LENGTH) {
    return description;
  }
  return (
    description.substring(0, JOBICY_MAX_DESCRIPTION_LENGTH - 1).trimEnd() + '…'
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
