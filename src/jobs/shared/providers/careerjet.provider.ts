import axios, { AxiosInstance } from 'axios';
import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderSearchFilter,
  SearchPlanContext,
} from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import { isCountryCode } from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import { htmlToText } from './html-text.util';
import { RequestSpacer, retryAfterMs } from './request-spacer';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * Top level of `GET /v4/query`: `type: 'JOBS'` with the jobs, or
 * `type: 'LOCATIONS'` when no search ran (an ambiguous location).
 */
interface CareerjetResponse {
  type?: unknown;
  hits?: unknown;
  jobs?: unknown;
}

/** One job of a response; every field is read defensively. */
interface CareerjetJob {
  title?: unknown;
  company?: unknown;
  date?: unknown;
  description?: unknown;
  locations?: unknown;
  salary_min?: unknown;
  salary_max?: unknown;
  salary_type?: unknown;
  salary_currency_code?: unknown;
  url?: unknown;
}

/** Source id of every listing this provider returns. */
export const CAREERJET_SOURCE = 'careerjet';

/** Name credited next to Careerjet jobs ("View on Careerjet"). */
export const CAREERJET_ATTRIBUTION_NAME = 'Careerjet';

/** Jobs asked for in the one request of a search (first page only). */
export const CAREERJET_PAGE_SIZE = 50;

/** Query-log freshness when `CAREERJET_QUERY_TTL_MS` is unset or invalid. */
export const DEFAULT_CAREERJET_QUERY_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * The Careerjet locale (site) searched for each country, from the locale
 * list of Careerjet's official API client
 * (github.com/careerjet/careerjet-api-client-python). Where a country has
 * two sites, its majority language is chosen: Belgium nl_BE, Canada
 * en_CA, Switzerland de_CH, China zh_CN, Ukraine uk_UA, Vietnam vi_VN.
 */
export const CAREERJET_LOCALES: Readonly<Record<string, string>> = {
  AE: 'en_AE',
  AR: 'es_AR',
  AT: 'de_AT',
  AU: 'en_AU',
  BD: 'en_BD',
  BE: 'nl_BE',
  BO: 'es_BO',
  BR: 'pt_BR',
  CA: 'en_CA',
  CH: 'de_CH',
  CL: 'es_CL',
  CN: 'zh_CN',
  CO: 'es_CO',
  CR: 'es_CR',
  CZ: 'cs_CZ',
  DE: 'de_DE',
  DK: 'da_DK',
  DO: 'es_DO',
  EC: 'es_EC',
  ES: 'es_ES',
  FI: 'fi_FI',
  FR: 'fr_FR',
  GB: 'en_GB',
  GT: 'es_GT',
  HK: 'en_HK',
  HU: 'hu_HU',
  IE: 'en_IE',
  IN: 'en_IN',
  IT: 'it_IT',
  JP: 'ja_JP',
  KR: 'ko_KR',
  KW: 'en_KW',
  LU: 'fr_LU',
  MA: 'fr_MA',
  MX: 'es_MX',
  MY: 'en_MY',
  NL: 'nl_NL',
  NO: 'no_NO',
  NZ: 'en_NZ',
  OM: 'en_OM',
  PA: 'es_PA',
  PE: 'es_PE',
  PH: 'en_PH',
  PK: 'en_PK',
  PL: 'pl_PL',
  PR: 'es_PR',
  PT: 'pt_PT',
  PY: 'es_PY',
  QA: 'en_QA',
  RU: 'ru_RU',
  SA: 'en_SA',
  SE: 'sv_SE',
  SG: 'en_SG',
  SK: 'sk_SK',
  TR: 'tr_TR',
  TW: 'en_TW',
  UA: 'uk_UA',
  US: 'en_US',
  UY: 'es_UY',
  VE: 'es_VE',
  VN: 'vi_VN',
  ZA: 'en_ZA',
};

const DEFAULT_BASE_URL = 'https://search.api.careerjet.net';
const SEARCH_PATH = '/v4/query';

/** One retry, one second after the failed attempt. */
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 1000;
// Per-attempt HTTP timeout.
const REQUEST_TIMEOUT_MS = 15000;

/**
 * Default minimum gap between request starts; a 429 pauses every request
 * for its `Retry-After` (default 60 s). Override with
 * `CAREERJET_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

const USER_AGENT = 'Curri-JobSearch/1.0 (server-side job search for Curri)';

/** Host of the per-request tracking links Careerjet returns as job URLs. */
const TRACKING_HOST = 'jobviewtrack.com';

/** Multipliers that turn a per-period salary (`salary_type`) into an annual one. */
const SALARY_TYPE_TO_ANNUAL: Record<string, number> = {
  Y: 1,
  M: 12,
  W: 52,
  D: 260,
  H: 2080,
};

/** Most distinct 403 messages logged; later ones are only counted as failures. */
const MAX_LOGGED_REFUSALS = 50;

/**
 * Hybrid work in a title or excerpt (accents removed, lowercase), not the
 * technology ("hybrid cloud", "nube híbrida", "hybrid apps").
 */
const HYBRID_WORDS =
  /(?<!nube )\b(hibrido|hibrida|hybrid)\b(?! (cloud|apps?|mobile))/g;
/** On-site work stated as such. */
const ON_SITE_WORDS = /\bpresencial\b/g;
/** Phrases that state a remote job, in a title or excerpt. */
const REMOTE_PHRASES = new RegExp(
  [
    '\\b100 ?% ?remot[oae]\\b',
    '\\btrabajo remoto\\b',
    '\\btrabalho remoto\\b',
    '\\bmodalidad remota\\b',
    '\\bfull[ -]?remote\\b',
    '\\bfully remote\\b',
    '\\bremote (position|role|job)\\b',
    '\\bwork from home full[ -]?time\\b',
    '\\bteletrabajo\\b',
    '\\bwork from anywhere\\b',
  ].join('|'),
  'g',
);
/**
 * "Remote" or "Remoto" as its own word in a title ("Developer - Remote",
 * "Desarrollador/a Remoto/a"), not a technical term ("remote sensing",
 * "remote teams").
 */
const TITLE_REMOTE_MARKER =
  /\b(remote|remoto|remota)\b(?! (sensing|sensors?|teams?|monitoring|controls?|access|desktop))/g;
/** Remote work open to anyone: "anywhere", but not "anywhere in Spain". */
const ANYWHERE_WORDS = /\banywhere\b(?! in\b)/g;
/** Words that negate the phrase right after them ("no remoto", "sin home office"). */
const NEGATIONS = new Set(['no', 'sin', 'not', 'non', 'without']);

/**
 * The external id of a Careerjet job: Careerjet gives no id and its job URL
 * is a tracking link that changes on every request, so the id is the first
 * 32 hex characters of the SHA-256 of the normalized "locale | title |
 * company | locations" (lowercase, accents removed, spaces collapsed). The
 * same job keeps its id across searches of one site; two jobs with the
 * same title, company and locations on one site are one.
 */
export function careerjetJobId(
  locale: string,
  title: string,
  company: string,
  locations: string,
): string {
  const key = [locale, title, company, locations].map(normalizeText).join('|');
  return createHash('sha256').update(key).digest('hex').slice(0, 32);
}

/**
 * Where a job is done, from its title and excerpt (Careerjet has no field
 * for it). Case and accents are ignored, and a phrase right after "no",
 * "sin", "not", "non" or "without" (within two words) does not count:
 * 1. "híbrido", "hibrido" or "hybrid" (not "hybrid cloud") is hybrid;
 * 2. "presencial" is on-site;
 * 3. a remote phrase ("100% remoto", "trabajo remoto", "modalidad remota",
 *    "full remote", "fully remote", "remote position/role/job", "work from
 *    home full time", "teletrabajo", "work from anywhere") or "Remote" /
 *    "Remoto" as its own word in the title is remote: open to anyone when
 *    it says "anywhere" (unless "anywhere in <place>");
 * 4. anything else is on-site ("1 día de home office" included).
 */
export function careerjetArrangement(
  title: string,
  excerpt = '',
): 'hybrid' | 'remote' | 'worldwide' | 'onsite' {
  const titleText = normalizeText(title);
  const text = `${titleText}\n${normalizeText(excerpt)}`;
  if (stated(text, HYBRID_WORDS)) {
    return 'hybrid';
  }
  if (stated(text, ON_SITE_WORDS)) {
    return 'onsite';
  }
  if (stated(text, REMOTE_PHRASES) || stated(titleText, TITLE_REMOTE_MARKER)) {
    return stated(text, ANYWHERE_WORDS) ? 'worldwide' : 'remote';
  }
  return 'onsite';
}

/** Whether `pattern` (global) matches `text` once without a negation before it. */
function stated(text: string, pattern: RegExp): boolean {
  for (const match of text.matchAll(pattern)) {
    const before = text
      .slice(0, match.index)
      .split(/[^a-z0-9%]+/)
      .filter((word) => word !== '')
      .slice(-2);
    if (!before.some((word) => NEGATIONS.has(word))) {
      return true;
    }
  }
  return false;
}

/**
 * Careerjet provider (`CAREERJET_API_KEY`): local jobs (on-site, hybrid,
 * remote) of one country, where the remote job boards only list remote
 * ones.
 *
 * `search` calls `GET /v4/query` with the Location country's locale
 * ({@link CAREERJET_LOCALES}; a country without one is not searched),
 * `keywords` = the query text, no `location` (country-wide),
 * `sort=relevance`, `page_size` 50, page 1, and the end user's IP and
 * User-Agent, which Careerjet requires with every search: a call without
 * them (`options.client`, see `requiresClient`) or without a Location is
 * not made. Requests carry the registered site as `Referer`, and come
 * from a server whose IP is registered in the Careerjet partner account.
 *
 * Jobs carry only an excerpt of their description (`descriptionComplete:
 * false`) and a tracking URL that changes per request (refreshed on every
 * upsert), so the id is {@link careerjetJobId}. Remote and hybrid work is
 * read from the title and excerpt ({@link careerjetArrangement}). Postings
 * credit Careerjet with a link to the job and are not syndicated.
 *
 * Failures are thrown as {@link JobProviderError}; a 403 (unregistered
 * server IP, undeclared referrer, missing end-user data) is
 * `not_configured`, its message logged once.
 *
 * @remarks
 * Environment variables:
 * - `CAREERJET_API_KEY`: the API key (required)
 * - `CAREERJET_REFERER`: the registered site sent as `Referer` (required)
 * - `CAREERJET_API_BASE_URL`: API origin (default
 *   https://search.api.careerjet.net)
 * - `CAREERJET_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `CAREERJET_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_CAREERJET_QUERY_TTL_MS})
 * - `JOBS_ALLOW_PRIVATE_CLIENT_IP`: `true` passes a non-public end-user
 *   IP on (local development); otherwise such a search has no end user
 *   and Careerjet is skipped. Production needs Express `trust proxy` so
 *   `req.ip` is the visitor's address, not the proxy's (see
 *   `searchClientOf`).
 */
@Injectable()
export class CareerjetProvider implements JobProvider {
  readonly source = CAREERJET_SOURCE;
  readonly attributionName = CAREERJET_ATTRIBUTION_NAME;
  readonly syndicationAllowed = false;
  /**
   * The public search passes its visitor's IP and User-Agent, so it may
   * search Careerjet (only with a Location, which it has none of today).
   */
  readonly publicBoard = true;
  readonly requiresClient = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs: number;

  private readonly logger = new LoggerService(CareerjetProvider.name);
  private readonly httpClient: AxiosInstance;
  private readonly spacer: RequestSpacer;
  private readonly apiKey: string;
  private readonly referer: string;
  /** Hosts a job URL may have: the tracking host and the API host. */
  private readonly jobUrlHosts: string[];
  /** 403 messages already logged. */
  private readonly loggedRefusals = new Set<string>();

  constructor() {
    this.apiKey = process.env.CAREERJET_API_KEY?.trim() ?? '';
    this.referer = process.env.CAREERJET_REFERER?.trim() ?? '';
    this.spacer = new RequestSpacer(
      CAREERJET_SOURCE,
      readNonNegativeInt(
        process.env.CAREERJET_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    );
    const ttl = readNonNegativeInt(
      process.env.CAREERJET_QUERY_TTL_MS,
      DEFAULT_CAREERJET_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_CAREERJET_QUERY_TTL_MS;

    const baseURL =
      process.env.CAREERJET_API_BASE_URL?.trim() || DEFAULT_BASE_URL;
    this.jobUrlHosts = [TRACKING_HOST, hostOf(baseURL)].filter(
      (host): host is string => !!host,
    );
    this.httpClient = axios.create({
      baseURL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
  }

  /**
   * Search one country's jobs on Careerjet.
   *
   * @param query - Query text; `filters.country` (ISO code) picks the
   *   Careerjet site searched, country-wide
   * @param options - Abort signal, deadline and the end user (`client`)
   * @returns Normalized listings; empty, without a request, without a
   *   Location, a locale for it or an end user
   * @throws JobProviderError when the key or referrer is missing
   *   (`not_configured`), the API refuses the call (403: `not_configured`)
   *   or fails after the retry, or the response has an unexpected shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    this.assertConfigured();
    const country = query.filters?.country;
    const locale = isCountryCode(country)
      ? CAREERJET_LOCALES[country]
      : undefined;
    if (!locale) {
      this.logger.debug(
        `No Careerjet site for ${country ?? 'a search without a Location'}: not searched`,
      );
      return [];
    }
    if (!options.client) {
      this.logger.debug(
        'Careerjet search without an end user (IP and User-Agent): not searched',
      );
      return [];
    }

    const params: Record<string, string> = {
      locale_code: locale,
      keywords: query.query.trim(),
      sort: 'relevance',
      page_size: String(CAREERJET_PAGE_SIZE),
      page: '1',
      user_ip: options.client.ip,
      user_agent: options.client.userAgent,
    };
    const response = await this.requestWithRetry(params, options);
    return this.transformResponse(response, country as string, locale);
  }

  /**
   * Whether {@link search} would make a request: only for an end user and
   * a Location country Careerjet has a site for.
   */
  canSearch(query: SearchQuery, context: SearchPlanContext): boolean {
    const country = query.filters?.country;
    return (
      context.hasClient &&
      isCountryCode(country) &&
      !!CAREERJET_LOCALES[country]
    );
  }

  /** Careerjet has no single-job lookup: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  private assertConfigured(): void {
    const missing = !this.apiKey
      ? 'CAREERJET_API_KEY'
      : !this.referer
        ? 'CAREERJET_REFERER'
        : null;
    if (missing) {
      this.logger.warn(`${missing} is not set: Careerjet calls are disabled`);
      throw new JobProviderError(
        CAREERJET_SOURCE,
        'not_configured',
        `${missing} is not set`,
      );
    }
  }

  /**
   * GET the search endpoint, retrying once after a network error, a timeout
   * or a 5xx. A 4xx fails fast (a 429 also pauses the request queue). Every
   * attempt waits for its turn in the shared {@link RequestSpacer}. Once
   * `signal` is aborted no further attempt is made.
   */
  private async requestWithRetry(
    params: Record<string, string>,
    { signal, deadline }: ProviderCallOptions,
  ): Promise<CareerjetResponse> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      await this.spacer.acquire({ signal, deadline });
      if (signal?.aborted) {
        break;
      }
      try {
        const { data } = await this.httpClient.get<CareerjetResponse>(
          SEARCH_PATH,
          {
            params,
            signal,
            headers: {
              Authorization: `Basic ${Buffer.from(`${this.apiKey}:`).toString('base64')}`,
              Referer: this.referer,
            },
          },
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
          `Careerjet API request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}: ${this.describeFailure(error)}), retrying in ${RETRY_DELAY_MS}ms...`,
        );
        await this.delay(RETRY_DELAY_MS, signal);
        if (signal?.aborted) {
          break;
        }
      }
    }

    if (signal?.aborted) {
      throw new JobProviderError(
        CAREERJET_SOURCE,
        'timeout',
        'Careerjet API request was aborted',
      );
    }
    throw this.toProviderError(lastError, [params.user_ip, params.user_agent]);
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
  private toProviderError(error: unknown, endUser: string[]): JobProviderError {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;

      if (status === 403) {
        const reason = redact(refusalMessage(error.response?.data), endUser);
        if (
          !this.loggedRefusals.has(reason) &&
          this.loggedRefusals.size < MAX_LOGGED_REFUSALS
        ) {
          this.loggedRefusals.add(reason);
          this.logger.warn(
            `Careerjet API refused the request (HTTP 403): ${reason}`,
          );
        }
        return new JobProviderError(
          CAREERJET_SOURCE,
          'not_configured',
          `Careerjet API refused the request (HTTP 403): ${reason}`,
          { status },
        );
      }

      if (status === 429) {
        const pauseMs = retryAfterMs(error.response?.headers?.['retry-after']);
        this.spacer.pauseUntil(Date.now() + pauseMs);
        this.logger.warn(
          `Careerjet API rate limit exceeded (HTTP 429); requests paused for ${pauseMs}ms`,
        );
        return new JobProviderError(
          CAREERJET_SOURCE,
          'rate_limited',
          'Careerjet API rate limit exceeded (HTTP 429)',
          { status },
        );
      }

      if (
        status === undefined &&
        (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
      ) {
        this.logger.warn('Careerjet API request timed out');
        return new JobProviderError(
          CAREERJET_SOURCE,
          'timeout',
          'Careerjet API request timed out',
          {},
        );
      }

      const message = redact(
        `Careerjet API error: HTTP ${status ?? 'unknown'}: ${error.message}`,
        endUser,
      );
      this.logger.warn(message);
      return new JobProviderError(CAREERJET_SOURCE, 'http', message, {
        status,
      });
    }

    const reason = error instanceof Error ? error.message : 'unknown error';
    const message = redact(`Careerjet API error: ${reason}`, endUser);
    this.logger.warn(message);
    return new JobProviderError(CAREERJET_SOURCE, 'http', message);
  }

  /**
   * The response's jobs as listings of `country`, without repeated ids;
   * none for a `LOCATIONS` answer (no search ran).
   *
   * @throws JobProviderError (`invalid_response`) when `jobs` is not an
   *   array
   */
  private transformResponse(
    response: CareerjetResponse,
    country: string,
    locale: string,
  ): JobListing[] {
    if (response?.type === 'LOCATIONS') {
      this.logger.debug('Careerjet answered LOCATIONS: no search ran');
      return [];
    }
    const jobs = response?.jobs;
    if (!Array.isArray(jobs)) {
      this.logger.warn('Careerjet API returned unexpected response structure');
      throw new JobProviderError(
        CAREERJET_SOURCE,
        'invalid_response',
        'Careerjet API returned unexpected response structure',
      );
    }

    const listings: JobListing[] = [];
    const ids = new Set<string>();
    for (const job of jobs as unknown[]) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.normalizeJob(job as CareerjetJob, country, locale);
      if (listing && !ids.has(listing.id)) {
        ids.add(listing.id);
        listings.push(listing);
      }
    }
    return listings;
  }

  /** One job as a listing, or null when its URL is not a Careerjet link. */
  private normalizeJob(
    job: CareerjetJob,
    country: string,
    locale: string,
  ): JobListing | null {
    const url = httpUrlOrEmpty(job.url);
    const host = url ? hostOf(url) : undefined;
    if (
      !host ||
      !this.jobUrlHosts.some(
        (allowed) => host === allowed || host.endsWith(`.${allowed}`),
      )
    ) {
      this.logger.debug('Careerjet job without a Careerjet job URL skipped');
      return null;
    }

    const title = stringOr(job.title, '').trim() || 'Untitled Position';
    const company = stringOr(job.company, '').trim() || 'Unknown Company';
    const locations = stringOr(job.locations, '').trim();
    const description = htmlToText(stringOr(job.description, ''));
    const arrangement = careerjetArrangement(title, description);
    const multiplier =
      SALARY_TYPE_TO_ANNUAL[stringOr(job.salary_type, '').trim().toUpperCase()];
    const posted = new Date(stringOr(job.date, ''));

    const listing: JobListing = {
      id: careerjetJobId(locale, title, company, locations),
      title,
      company,
      description: description || 'No description available.',
      descriptionComplete: false,
      url,
      location:
        arrangement === 'hybrid' ? `Hybrid: ${locations}`.trim() : locations,
      isRemote: arrangement === 'remote' || arrangement === 'worldwide',
      salaryMin: annualize(job.salary_min, multiplier),
      salaryMax: annualize(job.salary_max, multiplier),
      salaryCurrency:
        stringOr(job.salary_currency_code, '').trim() || undefined,
      postedDate: posted,
      country,
      source: CAREERJET_SOURCE,
    };
    if (arrangement === 'remote') {
      listing.remoteScope = 'unknown';
    } else if (arrangement === 'worldwide') {
      listing.remoteScope = 'worldwide';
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

/** `text` with every given value (the end user's IP and User-Agent) blanked out. */
function redact(text: string, values: string[]): string {
  return values
    .filter((value) => value.length > 0)
    .reduce((result, value) => result.split(value).join('[end user]'), text);
}

/** The message of a 403 body (JSON `message`/`error`, or text), short. */
function refusalMessage(data: unknown): string {
  const raw =
    typeof data === 'string'
      ? data
      : data && typeof data === 'object'
        ? [
            (data as Record<string, unknown>).message,
            (data as Record<string, unknown>).error,
          ].find((value): value is string => typeof value === 'string')
        : undefined;
  return (raw ?? 'no reason given').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Lowercase, accents removed, whitespace collapsed. */
function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * An amount (a number or numeric text) times the period multiplier,
 * rounded; undefined when it is not a number or the period is unknown.
 */
function annualize(
  amount: unknown,
  multiplier: number | undefined,
): number | undefined {
  const value =
    typeof amount === 'number'
      ? amount
      : typeof amount === 'string' && amount.trim() !== ''
        ? Number(amount)
        : Number.NaN;
  if (!Number.isFinite(value) || multiplier === undefined) {
    return undefined;
  }
  return Math.round(value * multiplier);
}

/** The lowercase hostname of a URL, or undefined when it is not one. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/** A non-negative integer from the environment, else `fallback`. */
function readNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}
