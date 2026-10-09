import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderPaging,
  ProviderSearchFilter,
  SearchPlanContext,
} from '../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../types/job.types';
import {
  countryCodeFromName,
  isCountryCode,
} from '../countries/countries.util';
import { regionCountryCodes } from '../countries/regions';
import { JobProviderError } from '../errors/job-errors';
import {
  annualizeSalary,
  newestDate,
  remoteLocationText,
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
 * Top level of `GET /v4/query`: `type: 'JOBS'` with the jobs, or
 * `type: 'LOCATIONS'` when no search ran (an ambiguous location).
 */
interface CareerjetResponse {
  type?: unknown;
  hits?: unknown;
  pages?: unknown;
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

/**
 * Paging of a search: 20 jobs a page (what the API returns, whatever
 * `page_size` asks for), pages 1 to 10 (`JOBS_MAX_PAGES_PER_QUERY` caps it
 * lower by default).
 */
export const CAREERJET_PAGING: ProviderPaging = { pageSize: 20, maxPages: 10 };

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

/**
 * Default minimum gap between request starts; a 429 pauses every request
 * for its `Retry-After` (default 60 s). Override with
 * `CAREERJET_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

/** Host of the per-request tracking links Careerjet returns as job URLs. */
const TRACKING_HOST = 'jobviewtrack.com';

/** Multipliers that turn a per-period salary (`salary_type`) into an annual one. */
const SALARY_TYPE_TO_ANNUAL: Record<string, number> = {
  y: 1,
  m: 12,
  w: 52,
  d: 260,
  h: 2080,
};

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
/**
 * A title that opens a remote job to anyone: "worldwide", "anywhere in the
 * world", "global remote", "cualquier parte del mundo", or "anywhere" (not
 * "anywhere in Spain").
 */
const WORLDWIDE_WORDS =
  /\bworldwide\b|\banywhere in the world\b|\bglobal(ly)? remote\b|\bcualquier (parte|lugar) del mundo\b|\banywhere\b(?! in\b)/g;
/** Most words of a country or region name looked up in a title. */
const MAX_PLACE_WORDS = 4;
/** Two-letter words read as countries in a title, as written. */
const TITLE_COUNTRY_CODES = new Set(['US', 'UK']);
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
 *    "Remoto" as its own word in the title is remote (who may apply:
 *    {@link careerjetRemoteReach});
 * 4. anything else is on-site ("1 día de home office" included).
 */
export function careerjetArrangement(
  title: string,
  excerpt = '',
): 'hybrid' | 'remote' | 'onsite' {
  const titleText = normalizeText(title);
  const text = `${titleText}\n${normalizeText(excerpt)}`;
  if (stated(text, HYBRID_WORDS)) {
    return 'hybrid';
  }
  if (stated(text, ON_SITE_WORDS)) {
    return 'onsite';
  }
  if (stated(text, REMOTE_PHRASES) || stated(titleText, TITLE_REMOTE_MARKER)) {
    return 'remote';
  }
  return 'onsite';
}

/** Who may apply to a remote Careerjet job ({@link careerjetRemoteReach}). */
export interface CareerjetReach {
  remoteScope: RemoteScope;
  /** ISO codes, sorted; regions expanded to their countries. */
  locationRestrictions: string[];
  /** The listing's location line. */
  location: string;
}

/**
 * Who may apply to a remote job found on the Careerjet site of `country`.
 * Careerjet searches one country's market, so the job is open to that
 * country, unless its TITLE says otherwise (the excerpt is too noisy):
 * worldwide words ("worldwide", "anywhere in the world", "global remote",
 * "work from anywhere", not "anywhere in <place>") open it to anyone;
 * countries or regions it names ("Remote - USA", "Remoto LATAM") restrict
 * it to those. The location line follows the other boards ("Remote:
 * Argentina", "Remote, worldwide", "Remote: LATAM").
 */
export function careerjetRemoteReach(
  title: string,
  country: string,
): CareerjetReach {
  if (stated(normalizeText(title), WORLDWIDE_WORDS)) {
    return {
      remoteScope: 'worldwide',
      locationRestrictions: [],
      location: remoteLocationText('worldwide', []),
    };
  }
  const named = titlePlaces(title);
  const codes = named.codes.length > 0 ? named.codes : [country];
  return {
    remoteScope: 'restricted',
    locationRestrictions: codes,
    location: remoteLocationText(
      'restricted',
      codes,
      named.regionListed ? named.words : [],
    ),
  };
}

/**
 * The countries and regions a title names, longest names first ("United
 * States" before "States"): region words (LATAM, EMEA, APAC, Europe, Latin
 * America) and English country names, any case; an acronym (USA, UAE, and
 * the two-letter US and UK) only in capitals, so "usa React" or "IT" is no
 * country. `codes` are sorted, regions expanded; `words` are the names as
 * written.
 */
function titlePlaces(title: string): {
  codes: string[];
  words: string[];
  regionListed: boolean;
} {
  const tokens = title.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const codes = new Set<string>();
  const words: string[] = [];
  let regionListed = false;
  for (let start = 0; start < tokens.length; start++) {
    for (let size = MAX_PLACE_WORDS; size >= 1; size--) {
      if (start + size > tokens.length) {
        continue;
      }
      const name = tokens.slice(start, start + size).join(' ');
      const region = regionCountryCodes(name);
      const code = region ? null : titleCountryCode(name);
      if (!region && !code) {
        continue;
      }
      if (region) {
        regionListed = true;
        region.forEach((regionCode) => codes.add(regionCode));
      } else if (code) {
        codes.add(code);
      }
      if (!words.includes(name)) {
        words.push(name);
      }
      start += size - 1;
      break;
    }
  }
  return { codes: [...codes].sort(), words, regionListed };
}

/** The country a title word or phrase names ({@link titlePlaces}). */
function titleCountryCode(name: string): string | null {
  if (name.length <= 3 && name !== name.toUpperCase()) {
    return null;
  }
  if (name.length === 2 && !TITLE_COUNTRY_CODES.has(name)) {
    return null;
  }
  return countryCodeFromName(name);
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
 * Whether a Careerjet search has jobs after `page`, from its raw response:
 * its `pages`, else its `hits`, else a full page; never past page 10 nor
 * after a `LOCATIONS` answer.
 */
function careerjetHasMore(response: CareerjetResponse, page: number): boolean {
  if (response.type === 'LOCATIONS' || page >= CAREERJET_PAGING.maxPages) {
    return false;
  }
  const { pages, hits, jobs } = response;
  if (typeof pages === 'number' && Number.isFinite(pages)) {
    return page < pages;
  }
  if (typeof hits === 'number' && Number.isFinite(hits)) {
    return page * CAREERJET_PAGING.pageSize < hits;
  }
  return Array.isArray(jobs) && jobs.length >= CAREERJET_PAGING.pageSize;
}

/**
 * Careerjet provider (`CAREERJET_API_KEY`): local jobs (on-site, hybrid,
 * remote) of one country, where the remote job boards only list remote
 * ones.
 *
 * `search` calls `GET /v4/query` with the Location country's locale
 * ({@link CAREERJET_LOCALES}; a country without one is not searched),
 * `keywords` = the query text, no `location` (country-wide),
 * `sort=relevance`, `page_size` 20, `page` 1 ({@link searchPage} reads
 * the next ones, {@link CAREERJET_PAGING}), and the end user's IP and
 * User-Agent, which Careerjet requires with every search: a call without
 * them (`options.client`, see `requiresClient`) or without a Location is
 * not made. Requests carry the registered site as `Referer`, and come
 * from a server whose IP is registered in the Careerjet partner account.
 *
 * Jobs carry only an excerpt of their description (`descriptionComplete:
 * false`) and a tracking URL that changes per request (refreshed on every
 * upsert), so the id is {@link careerjetJobId}. Remote and hybrid work is
 * read from the title and excerpt ({@link careerjetArrangement}); a remote
 * job is open to the searched country unless its title says otherwise
 * ({@link careerjetRemoteReach}). Postings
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
  readonly paging = CAREERJET_PAGING;

  private readonly logger = new LoggerService(CareerjetProvider.name);
  private readonly http: ProviderHttpClient;
  private readonly apiKey: string;
  private readonly referer: string;
  /** Hosts a job URL may have: the tracking host and the API host. */
  private readonly jobUrlHosts: string[];

  constructor() {
    this.apiKey = process.env.CAREERJET_API_KEY?.trim() ?? '';
    this.referer = process.env.CAREERJET_REFERER?.trim() ?? '';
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
    this.http = new ProviderHttpClient({
      source: CAREERJET_SOURCE,
      label: 'Careerjet API',
      baseURL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.CAREERJET_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      requestHeaders: () => ({
        Authorization: `Basic ${Buffer.from(`${this.apiKey}:`).toString('base64')}`,
        Referer: this.referer,
      }),
      // Unregistered server IP, undeclared referrer, missing end-user data.
      refusalStatuses: [403],
      logRefusalsOnce: true,
      sensitiveParams: ['user_ip', 'user_agent'],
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
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page of {@link search} (`page` 1 to 10). `hasMore` reads the raw
   * `pages` (else `hits`, else a full page), before repeated jobs are
   * dropped; `newestPostedAt` is the newest raw `date`.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    this.assertConfigured();
    const country = query.filters?.country;
    const locale = isCountryCode(country)
      ? CAREERJET_LOCALES[country]
      : undefined;
    if (!locale) {
      this.logger.debug(
        `No Careerjet site for ${country ?? 'a search without a Location'}: not searched`,
      );
      return { listings: [], hasMore: false };
    }
    if (!callOptions.client) {
      this.logger.debug(
        'Careerjet search without an end user (IP and User-Agent): not searched',
      );
      return { listings: [], hasMore: false };
    }
    if (page > CAREERJET_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }

    const params: Record<string, string> = {
      locale_code: locale,
      keywords: query.query.trim(),
      sort: 'relevance',
      page_size: String(CAREERJET_PAGING.pageSize),
      page: String(page),
      user_ip: callOptions.client.ip,
      user_agent: callOptions.client.userAgent,
    };
    const response = await this.http.get<CareerjetResponse>(
      SEARCH_PATH,
      params,
      callOptions,
    );
    const listings = this.transformResponse(
      response,
      country as string,
      locale,
    );
    const hasMore = careerjetHasMore(response, page);
    const newestPostedAt = newestDate(
      (Array.isArray(response.jobs) ? (response.jobs as unknown[]) : []).map(
        (job) =>
          job && typeof job === 'object'
            ? new Date(stringOr((job as CareerjetJob).date, ''))
            : undefined,
      ),
    );
    return newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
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
    const reach =
      arrangement === 'remote' ? careerjetRemoteReach(title, country) : null;
    const salary = annualizeSalary(
      numericAmount(job.salary_min),
      numericAmount(job.salary_max),
      job.salary_type,
      SALARY_TYPE_TO_ANNUAL,
    );
    const posted = new Date(stringOr(job.date, ''));

    const listing: JobListing = {
      id: careerjetJobId(locale, title, company, locations),
      title,
      company,
      description: description || 'No description available.',
      descriptionComplete: false,
      url,
      location: reach
        ? reach.location
        : arrangement === 'hybrid'
          ? `Hybrid: ${locations}`.trim()
          : locations,
      isRemote: arrangement === 'remote',
      salaryMin: salary.min,
      salaryMax: salary.max,
      salaryCurrency:
        stringOr(job.salary_currency_code, '').trim() || undefined,
      postedDate: posted,
      country,
      source: CAREERJET_SOURCE,
    };
    if (reach) {
      listing.remoteScope = reach.remoteScope;
      listing.locationRestrictions = reach.locationRestrictions;
    }
    return listing;
  }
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

/** An amount given as a number or numeric text, as a number; else undefined. */
function numericAmount(amount: unknown): number | undefined {
  const value =
    typeof amount === 'number'
      ? amount
      : typeof amount === 'string' && amount.trim() !== ''
        ? Number(amount)
        : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
}
