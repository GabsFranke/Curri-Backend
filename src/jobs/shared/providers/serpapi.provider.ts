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
} from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import {
  countryCodeFromName,
  countryName,
  isCountryCode,
  searchCountryName,
} from '../countries/countries.util';
import { marketLanguages } from '../countries/market-languages.util';
import { JobProviderError } from '../errors/job-errors';
import {
  capDescription,
  firstKnownLabel,
  newestDate,
  normalizeLabel,
  remoteLocationText,
  stringArray,
  stringOr,
} from '../postings/listing-normalizers';
import {
  FailedResponse,
  FailureVerdict,
  ProviderHttpClient,
  readNonNegativeInt,
} from './http/provider-http-client';
import {
  MAX_ALLOWANCE_PAUSE_MS,
  ProviderAllowance,
} from './provider-allowance';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * Top level of `GET /search.json?engine=google_jobs`.
 *
 * @see https://serpapi.com/google-jobs-api
 */
interface SerpApiSearchResponse {
  search_metadata?: unknown;
  error?: unknown;
  jobs_results?: unknown;
  serpapi_pagination?: unknown;
}

/** One job of `jobs_results`; every field is read defensively. */
interface SerpApiJob {
  title?: unknown;
  company_name?: unknown;
  location?: unknown;
  description?: unknown;
  extensions?: unknown;
  detected_extensions?: unknown;
  apply_options?: unknown;
  share_link?: unknown;
  job_id?: unknown;
}

/**
 * The two fields read from `GET /account.json` (free). The body also
 * echoes the API key, so it is never logged.
 *
 * @see https://serpapi.com/account-api
 */
interface SerpApiAccount {
  plan_renewal_date?: unknown;
  total_searches_left?: unknown;
}

/** Source id of every listing this provider returns. */
export const SERPAPI_SOURCE = 'serpapi';

/** Name in messages and logs. */
export const SERPAPI_LABEL = 'Google Jobs (SerpApi)';

/**
 * Paging of a search: up to 10 jobs a page (Google's page size), at most 3
 * pages (`JOBS_MAX_PAGES_PER_QUERY` caps it lower by default). Each page is
 * one search of the monthly quota.
 */
export const SERPAPI_PAGING: ProviderPaging = { pageSize: 10, maxPages: 3 };

/**
 * Query-log freshness when `SERPAPI_QUERY_TTL_MS` is unset or invalid: every
 * search spends the monthly quota, so a query is fetched once a day.
 */
export const DEFAULT_SERPAPI_QUERY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Pause after a 429 that is not "run out of searches": the hourly
 * throughput cap, for which SerpApi gives no wait.
 */
export const SERPAPI_HOURLY_CAP_PAUSE_MS = 15 * 60 * 1000;

/**
 * Timeout of the Account API lookup of the plan renewal date, which runs
 * detached from the search that found the quota used up.
 */
export const SERPAPI_ACCOUNT_TIMEOUT_MS = 10_000;

/** How long the token of a next page is kept for {@link SerpApiProvider.searchPage}. */
export const SERPAPI_PAGE_TOKEN_TTL_MS = 30 * 60 * 1000;

/**
 * Codes (lowercase, as `gl` takes them) of the 104 countries Google Jobs
 * supports, from https://serpapi.com/google-jobs-countries (2026-10-14).
 * `uk` is listed there besides `gb`.
 */
export const GOOGLE_JOBS_COUNTRIES: readonly string[] = (
  'ae ag ai ao ar as at be bf bh bi bj bo br bs bz ca cd cf cg ch ci cl ' +
  'cm co cr cu cv de dj dk dm do dz ec eg es fr ga gb gh gm gr gt gy hk ' +
  'hn ht id in iq it jm jo jp kw lk ly ma ml mu mx my mz na ng ni nl om ' +
  'pa pe ph pk pr ps pt py qa ru rw sa sg sl sn sr st sv td tg th tn tt ' +
  'tw ug uk us uy vc ve vi vn za zm zw'
).split(' ');

const GOOGLE_JOBS_COUNTRY_SET = new Set(GOOGLE_JOBS_COUNTRIES);

/**
 * Codes whose {@link searchCountryName} matches no Country-type location
 * in SerpApi's Locations API (`GET https://serpapi.com/locations.json?q=
 * <name>`, checked 2026-10-14): Hong Kong, Macau, Palestine, Reunion and
 * Turks and Caicos Islands match only a Region-type location, Aland
 * Islands none. Their searches send no `location`, only `gl` where Google
 * Jobs supports it (HK, PS); for the others nothing would place the
 * search in the country, so {@link SerpApiProvider.canSearch} declines
 * them.
 */
export const NO_SERPAPI_COUNTRY_LOCATION: ReadonlySet<string> = new Set([
  'AX',
  'HK',
  'MO',
  'PS',
  'RE',
  'TC',
]);

const BASE_URL = 'https://serpapi.com';
const SEARCH_PATH = '/search.json';
const ACCOUNT_PATH = '/account.json';

/**
 * Default minimum gap between request starts. Override with
 * `SERPAPI_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

/** Most page tokens kept; the oldest is dropped first. */
const MAX_PAGE_TOKENS = 1000;

/** The 429 body of a used-up monthly quota: "Your account has run out of searches." */
const OUT_OF_SEARCHES = /run out of searches/i;

/** The HTTP 200 `error` of an empty search: "Google hasn't returned any results for this query." */
const NO_RESULTS = /hasn['’]t returned any results/i;

/**
 * A folded `extensions` entry (see {@link serpApiPostedDate}) with the
 * posting's age: a number (a trailing "+" allowed, "30+ dias") and a unit
 * word, with or without the language's "ago" words ("3 days ago", "hace 3
 * dias", "ha 2 dias", "il y a 5 heures", "vor 3 tagen", "2 settimane fa",
 * "3 dagen geleden", "3 dni temu").
 */
const POSTED_AGO =
  /^(?:(?:hace|ha|il y a|vor) )?(\d+)\+? ([a-z]+)(?: (?:ago|atras|fa|geleden|temu))?$/;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Milliseconds of each folded {@link POSTED_AGO} unit word, singular and
 * plural, in English, Spanish and Portuguese, French, German, Italian,
 * Dutch and Polish (in that order on each line); a month is 30 days.
 */
const AGE_UNIT_MS: ReadonlyMap<string, number> = new Map(
  (
    [
      [
        HOUR_MS,
        'hour hours hora horas heure heures stunde stunden ora ore uur uren godzina godzine godziny godzin',
      ],
      [
        DAY_MS,
        'day days dia dias jour jours tag tage tagen giorno giorni dag dagen dzien dni',
      ],
      [
        7 * DAY_MS,
        'week weeks semana semanas semaine semaines woche wochen settimana settimane weken tydzien tygodnie tygodni',
      ],
      [
        30 * DAY_MS,
        'month months mes meses mois monat monate monaten mese mesi maand maanden miesiac miesiace miesiecy',
      ],
    ] as const
  ).flatMap(([ms, words]) =>
    words.split(' ').map((word): [string, number] => [word, ms]),
  ),
);

/**
 * Employment types by normalized `extensions` label, in English, Spanish,
 * Portuguese, French, German and Italian; any other maps to none.
 */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  tiempocompleto: 'FULLTIME',
  jornadacompleta: 'FULLTIME',
  tempointegral: 'FULLTIME',
  tempsplein: 'FULLTIME',
  vollzeit: 'FULLTIME',
  tempopieno: 'FULLTIME',
  parttime: 'PARTTIME',
  mediotiempo: 'PARTTIME',
  tiempoparcial: 'PARTTIME',
  meioperiodo: 'PARTTIME',
  tempspartiel: 'PARTTIME',
  teilzeit: 'PARTTIME',
  contractor: 'CONTRACTOR',
  contratista: 'CONTRACTOR',
  porcontrato: 'CONTRACTOR',
  concontrato: 'CONTRACTOR',
  prestadordeservicos: 'CONTRACTOR',
  prestataire: 'CONTRACTOR',
  auftragnehmer: 'CONTRACTOR',
  collaboratore: 'CONTRACTOR',
  internship: 'INTERN',
  practicas: 'INTERN',
  pasantia: 'INTERN',
  estagio: 'INTERN',
  stage: 'INTERN',
  praktikum: 'INTERN',
  tirocinio: 'INTERN',
};

/**
 * Normalized `extensions` labels read as a remote job: remote or home
 * working in the languages of {@link AGE_UNIT_MS} ("Work from home",
 * "Desde casa", "Home office", "Télétravail", "Homeoffice").
 */
const REMOTE_LABELS: ReadonlySet<string> = new Set([
  'workfromhome',
  'desdecasa',
  'trabajodesdecasa',
  'teletrabajo',
  'remoto',
  'trabajoremoto',
  'homeoffice',
  'trabalhoremoto',
  'teletrabalho',
  'teletravail',
  'lavorodacasa',
  'telelavoro',
  'thuiswerken',
  'pracazdalna',
]);

/**
 * The external id of a Google Jobs result. `job_id` is base64 JSON whose
 * `htidocid` names the posting; the `job_id` itself changes between
 * searches (its `fc` part), `htidocid` does not. When it holds none, the
 * first 32 hex characters of the SHA-1 of `job_id`.
 */
export function serpApiJobId(jobId: string): string {
  return (
    htidocidOf(jobId) ??
    createHash('sha1').update(jobId).digest('hex').slice(0, 32)
  );
}

/** The `htidocid` of a base64 JSON `job_id`; undefined when it holds none. */
function htidocidOf(jobId: string): string | undefined {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(jobId, 'base64').toString('utf8'),
    );
    const htidocid =
      decoded && typeof decoded === 'object'
        ? (decoded as Record<string, unknown>).htidocid
        : undefined;
    if (typeof htidocid === 'string' && htidocid.trim() !== '') {
      return htidocid.trim();
    }
  } catch {
    // Not base64 JSON.
  }
  return undefined;
}

/**
 * When a result was posted, from the first `extensions` entry giving its
 * age in hours, days, weeks or months (a month is 30 days) in one of the
 * languages of {@link AGE_UNIT_MS}: "3 days ago", "hace 3 días", "há 2
 * dias", "il y a 5 heures", "vor 3 Tagen", "2 settimane fa", "3 dagen
 * geleden", "3 dni temu", "30+ días". Entries are folded first (lowercase,
 * accents dropped, spaces collapsed), as searches send `hl` in the
 * country's market language. Undefined when no entry reads so.
 */
export function serpApiPostedDate(
  extensions: unknown,
  now: number = Date.now(),
): Date | undefined {
  for (const entry of stringArray(extensions)) {
    const folded = entry
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    const match = POSTED_AGO.exec(folded);
    const unitMs = match ? AGE_UNIT_MS.get(match[2]) : undefined;
    if (match && unitMs !== undefined) {
      return new Date(now - Number(match[1]) * unitMs);
    }
  }
  return undefined;
}

/**
 * Google Jobs through SerpApi (`SERPAPI_API_KEY`, metered: 1 search of the
 * monthly quota per request, so it is not on the public board).
 *
 * `search` calls `GET /search.json` with `engine=google_jobs` and `q` = the
 * query text; with a Location, `hl` = the country's first market language
 * ({@link marketLanguages}; live on 2026-10-14, Google returned no results
 * for `hl=en` in Argentina and 10 jobs for `hl=es`), `location` = its
 * English country name ({@link searchCountryName}) unless SerpApi has no
 * Country location for it ({@link NO_SERPAPI_COUNTRY_LOCATION}), plus `gl`
 * = its code when Google Jobs supports the country
 * ({@link GOOGLE_JOBS_COUNTRIES}); a Location neither places is not
 * searched. Without a Location, `hl=en`. The remote filter (`ltype`) is deprecated and had
 * no effect live, so only `country` is a search filter. `no_cache` is
 * never sent: an identical search within an hour is served from SerpApi's
 * cache for free. Google has no page offset: {@link searchPage} sends the
 * `next_page_token` the previous page returned, kept in memory for
 * {@link SERPAPI_PAGE_TOKEN_TTL_MS} by query, Location and page
 * ({@link SERPAPI_PAGING}). `getJob` always returns null.
 *
 * Results carry a full plain-text description, an apply link (its `utm_*`
 * parameters removed), the posting's age and schedule as text in the `hl`
 * language (`extensions`, read in English, Spanish, Portuguese, French,
 * German and Italian, and ages in Dutch and Polish too: see
 * {@link serpApiPostedDate}), and a free-text location. A job is remote
 * with an unknown reach when it is flagged `work_from_home`, an
 * `extensions` entry says so ("Work from home", "Desde casa", "Home
 * office", ...) or its location is "Anywhere"; anything else is on-site in
 * the country its location's last comma part names, in no country when
 * that part is a state or province code ("Austin, TX"), else in the
 * searched country. A result whose age no extension gives is undated.
 * There is no salary other than localized text, so none is read.
 *
 * Its results are mostly other boards' postings (JobLeads, BeBee, Jooble
 * and LinkedIn in a live search), and whether Google's terms allow
 * re-displaying Google Jobs data is unverified, hence
 * `syndicationAllowed: false`.
 *
 * Quota: there is no limit of our own; the quota error pauses the source
 * through its {@link ProviderAllowance} (`canSearch` is false meanwhile,
 * logged once, never shown to the user):
 * - a 429 "run out of searches" pauses it until the plan renews, read
 *   from the free Account API (`plan_renewal_date`), else for the recheck
 *   wait; the search fails at once, as the lookup runs on its own;
 * - any other 429 (the hourly throughput cap, no wait given) pauses it for
 *   {@link SERPAPI_HOURLY_CAP_PAUSE_MS}.
 *
 * Other failures are thrown as {@link JobProviderError}: 401 and 403 are
 * `not_configured`; an HTTP 200 with an `error` is an empty result when
 * Google returned nothing, else `http`, like `search_metadata.status`
 * "Error". The API key travels as the `api_key` parameter and is blanked
 * out of every message; the Account API body, which echoes it, is never
 * logged.
 *
 * @remarks
 * Environment variables:
 * - `SERPAPI_API_KEY`: the API key (required)
 * - `SERPAPI_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 * - `SERPAPI_QUERY_TTL_MS`: query-log freshness
 *   (default {@link DEFAULT_SERPAPI_QUERY_TTL_MS})
 * - `JOBS_PROVIDER_QUOTA_RECHECK_MS`: pause when the quota is used up and
 *   no renewal date is known (see {@link ProviderAllowance})
 */
@Injectable()
export class SerpApiProvider implements JobProvider {
  readonly source = SERPAPI_SOURCE;
  readonly syndicationAllowed = false;
  /** Every request spends the monthly quota: dashboard runs only. */
  readonly publicBoard = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs: number;
  readonly paging = SERPAPI_PAGING;

  /**
   * Whether a `job_id` without an `htidocid` was warned about: once per
   * process, as SerpApi changing its id format affects every result.
   */
  private static hashedIdsWarned = false;

  private readonly logger = new LoggerService(SerpApiProvider.name);
  private readonly apiKey: string;
  private readonly allowance: ProviderAllowance;
  private readonly http: ProviderHttpClient;
  /** Account API calls: outside the allowance, as they run once it closed. */
  private readonly accountHttp: ProviderHttpClient;
  /** Next-page tokens by {@link pageTokenKey}, oldest first. */
  private readonly pageTokens = new Map<
    string,
    { token: string; expiresAt: number }
  >();
  /** A "run out of searches" answer waits for its Account API lookup. */
  private renewalLookupDue = false;
  /** The Account API lookup running, if any (one at a time). */
  private renewalLookup: Promise<void> | undefined;

  constructor() {
    this.apiKey = process.env.SERPAPI_API_KEY?.trim() ?? '';
    const ttl = readNonNegativeInt(
      process.env.SERPAPI_QUERY_TTL_MS,
      DEFAULT_SERPAPI_QUERY_TTL_MS,
    );
    this.queryLogTtlMs = ttl > 0 ? ttl : DEFAULT_SERPAPI_QUERY_TTL_MS;

    this.allowance = new ProviderAllowance(
      SERPAPI_SOURCE,
      SERPAPI_LABEL,
      this.logger,
    );
    this.http = new ProviderHttpClient({
      source: SERPAPI_SOURCE,
      label: SERPAPI_LABEL,
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.SERPAPI_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      // A bad key (401) or a deleted account (403).
      refusalStatuses: [401, 403],
      logRefusalsOnce: true,
      sensitiveParams: ['api_key'],
      allowance: this.allowance,
      classifyFailure: (failure) => this.classifyFailure(failure),
    });
    this.accountHttp = new ProviderHttpClient({
      source: SERPAPI_SOURCE,
      label: 'SerpApi Account API',
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: 0,
      timeoutMs: SERPAPI_ACCOUNT_TIMEOUT_MS,
      maxRetries: 0,
      refusalStatuses: [401, 403],
      logRefusalsOnce: true,
      sensitiveParams: ['api_key'],
    });
  }

  /**
   * Search Google Jobs through SerpApi.
   *
   * @param query - Query text; `filters.country` (ISO code) searches from
   *   that country in its market language (`location` and `hl`, and `gl`
   *   when Google Jobs supports it)
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings (empty when Google returned nothing)
   * @throws JobProviderError when the key is missing (`not_configured`),
   *   the quota is used up (`quota_exhausted`), the API refuses the key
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
   * One page of {@link search} (`page` 1 to 3). A later page needs the
   * token the previous page of the same query and Location returned less
   * than {@link SERPAPI_PAGE_TOKEN_TTL_MS} ago; without one it is empty and
   * nothing is sent. `hasMore` is whether a next-page token came back;
   * `newestPostedAt` is the newest age read from `extensions`.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    this.assertConfigured();
    if (page > SERPAPI_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }

    const text = query.query.trim();
    const requested = query.filters?.country;
    const country = isCountryCode(requested) ? requested : undefined;
    const target = country ? countryTarget(country) : {};
    if (country && Object.keys(target).length === 0) {
      this.logger.debug(
        `${SERPAPI_LABEL}: no location or gl places a search in ${country}: not searched`,
      );
      return { listings: [], hasMore: false };
    }
    const params: Record<string, string> = {
      engine: 'google_jobs',
      q: text,
      hl: country ? marketLanguages(country)[0] : 'en',
      api_key: this.apiKey,
      ...target,
    };
    if (page > 1) {
      const token = this.pageToken(this.pageTokenKey(text, country, page));
      if (!token) {
        this.logger.debug(
          `${SERPAPI_LABEL}: no token for page ${page} of "${text}": not searched`,
        );
        return { listings: [], hasMore: false };
      }
      params.next_page_token = token;
    }

    const response = await this.fetchSearch(params, callOptions);
    const errorText = this.errorText(response?.error);
    if (errorText && NO_RESULTS.test(errorText)) {
      this.logger.log(
        `${SERPAPI_LABEL}: no results for "${text}" ${country ? `in ${country}` : 'without a Location'} (page ${page})`,
      );
      return { listings: [], hasMore: false };
    }
    if (errorText || searchStatus(response) === 'Error') {
      const reason = errorText || 'search_metadata.status is Error';
      this.logger.warn(`${SERPAPI_LABEL} search failed: ${reason}`);
      throw new JobProviderError(
        SERPAPI_SOURCE,
        'http',
        `${SERPAPI_LABEL} search failed: ${reason}`,
      );
    }
    const jobs = response?.jobs_results;
    if (!Array.isArray(jobs)) {
      this.logger.warn(
        `${SERPAPI_LABEL} returned unexpected response structure`,
      );
      throw new JobProviderError(
        SERPAPI_SOURCE,
        'invalid_response',
        `${SERPAPI_LABEL} returned unexpected response structure`,
      );
    }

    const now = Date.now();
    const listings = this.transformJobs(jobs as unknown[], country, now);
    if (jobs.length > 0 && listings.length === 0) {
      // A changed job shape, not "nothing matched": fail, so it is not query-logged.
      const reason = `none of the ${jobs.length} jobs of the page could be read`;
      this.logger.warn(`${SERPAPI_LABEL}: ${reason}`);
      throw new JobProviderError(
        SERPAPI_SOURCE,
        'invalid_response',
        `${SERPAPI_LABEL}: ${reason}`,
      );
    }
    const next = nextPageToken(response);
    if (next && page < SERPAPI_PAGING.maxPages) {
      this.keepPageToken(this.pageTokenKey(text, country, page + 1), next);
    }
    const newestPostedAt = newestDate(
      (jobs as unknown[]).map((job) =>
        job && typeof job === 'object'
          ? serpApiPostedDate((job as SerpApiJob).extensions, now)
          : undefined,
      ),
    );
    return newestPostedAt
      ? { listings, hasMore: !!next, newestPostedAt }
      : { listings, hasMore: !!next };
  }

  /**
   * Whether a search may be sent: false while the quota is used up, and
   * for a Location that neither `location` nor `gl` can place the search
   * in ({@link NO_SERPAPI_COUNTRY_LOCATION}).
   */
  canSearch(query?: SearchQuery): boolean {
    const country = query?.filters?.country;
    if (
      isCountryCode(country) &&
      Object.keys(countryTarget(country)).length === 0
    ) {
      return false;
    }
    return this.allowance.isOpen();
  }

  /** Google Jobs has no lookup by id through SerpApi: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  private assertConfigured(): void {
    if (!this.apiKey) {
      this.logger.warn(
        'SERPAPI_API_KEY is not set: SerpApi calls are disabled',
      );
      throw new JobProviderError(
        SERPAPI_SOURCE,
        'not_configured',
        'SERPAPI_API_KEY is not set',
      );
    }
  }

  /**
   * The verdict on a failed search: every 429 is a used-up quota. "Run out
   * of searches" pauses for the recheck wait until the Account API tells
   * the renewal date ({@link pauseUntilRenewal}); any other 429 is the
   * hourly cap.
   */
  private classifyFailure({
    status,
    data,
  }: FailedResponse): FailureVerdict | undefined {
    if (status !== 429) {
      return undefined;
    }
    const said = this.errorText(data);
    if (OUT_OF_SEARCHES.test(said)) {
      this.renewalLookupDue = true;
      return { kind: 'quota_exhausted', reason: 'monthly searches used up' };
    }
    return {
      kind: 'quota_exhausted',
      reason: said
        ? `hourly search limit reached: ${said}`
        : 'hourly search limit reached',
      until: Date.now() + SERPAPI_HOURLY_CAP_PAUSE_MS,
    };
  }

  /**
   * GETs a search; when it fails because the monthly searches ran out,
   * starts the renewal date lookup ({@link pauseUntilRenewal}) on its own
   * and rethrows at once, so the search fails as `quota_exhausted`
   * whatever the lookup takes.
   */
  private async fetchSearch(
    params: Record<string, string>,
    options: ProviderCallOptions,
  ): Promise<SerpApiSearchResponse> {
    try {
      return await this.http.get<SerpApiSearchResponse>(
        SEARCH_PATH,
        params,
        options,
      );
    } catch (error) {
      if (
        this.renewalLookupDue &&
        error instanceof JobProviderError &&
        error.kind === 'quota_exhausted'
      ) {
        this.renewalLookupDue = false;
        this.startRenewalLookup();
      }
      throw error;
    }
  }

  /**
   * Runs {@link pauseUntilRenewal} detached (no caller's signal, its own
   * {@link SERPAPI_ACCOUNT_TIMEOUT_MS} timeout), one at a time: a lookup
   * already running is not started again.
   */
  private startRenewalLookup(): void {
    if (this.renewalLookup) {
      return;
    }
    this.renewalLookup = this.pauseUntilRenewal()
      .catch((error: unknown) => {
        // Detached: an error must not become an unhandled rejection.
        this.logger.debug(
          `${SERPAPI_LABEL}: renewal lookup failed (${error instanceof Error ? error.message : 'unknown error'}); the recheck pause stands`,
        );
      })
      .finally(() => {
        this.renewalLookup = undefined;
      });
  }

  /**
   * After "run out of searches" (the allowance is paused for the recheck
   * wait): reads the free Account API and, when no search is left, keeps
   * the allowance paused until `plan_renewal_date` (at most
   * {@link MAX_ALLOWANCE_PAUSE_MS} away). When the lookup fails, searches
   * are left, or the date is unusable, the recheck pause stands. Only the
   * two fields are read; the body echoes the API key and is never logged.
   */
  private async pauseUntilRenewal(): Promise<void> {
    let account: SerpApiAccount | undefined;
    try {
      account = await this.accountHttp.get<SerpApiAccount>(ACCOUNT_PATH, {
        api_key: this.apiKey,
      });
    } catch (error) {
      this.logger.debug(
        `${SERPAPI_LABEL}: account lookup failed (${error instanceof Error ? error.message : 'unknown error'}); the recheck pause stands`,
      );
      return;
    }
    const left = account?.total_searches_left;
    if (typeof left === 'number' && left > 0) {
      this.logger.debug(
        `${SERPAPI_LABEL}: the account has searches left; the recheck pause stands`,
      );
      return;
    }
    const renewal = renewalTime(account?.plan_renewal_date);
    const now = Date.now();
    if (
      renewal === undefined ||
      renewal <= now ||
      renewal - now > MAX_ALLOWANCE_PAUSE_MS
    ) {
      this.logger.debug(
        `${SERPAPI_LABEL}: no usable plan renewal date; the recheck pause stands`,
      );
      return;
    }
    this.allowance.pauseUntil(renewal, 'monthly searches used up');
    this.logger.log(
      `${SERPAPI_LABEL}: the plan renews on ${new Date(renewal).toISOString()}; searches stay paused at least until then`,
    );
  }

  /**
   * The `error` text of a response body, without the API key and short.
   * The key is blanked out before the text is cut, so a key echoed near
   * the cut leaves no part behind.
   */
  private errorText(data: unknown): string {
    const raw =
      typeof data === 'string'
        ? data
        : data && typeof data === 'object'
          ? (data as { error?: unknown }).error
          : undefined;
    if (typeof raw !== 'string') {
      return '';
    }
    const text = this.apiKey ? raw.split(this.apiKey).join('[redacted]') : raw;
    return text.replace(/\s+/g, ' ').trim().slice(0, 200);
  }

  /** The key of a page's token: query text, Location and page. */
  private pageTokenKey(
    text: string,
    country: string | undefined,
    page: number,
  ): string {
    return JSON.stringify([text, country ?? '', page]);
  }

  /** The token of `key` while it is fresh; an expired one is dropped. */
  private pageToken(key: string): string | undefined {
    const entry = this.pageTokens.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      this.pageTokens.delete(key);
      return undefined;
    }
    return entry?.token;
  }

  /**
   * Keeps `token` under `key` for {@link SERPAPI_PAGE_TOKEN_TTL_MS},
   * dropping expired tokens, and the oldest past {@link MAX_PAGE_TOKENS}.
   */
  private keepPageToken(key: string, token: string): void {
    const now = Date.now();
    this.pageTokens.delete(key);
    for (const [oldKey, entry] of this.pageTokens) {
      if (entry.expiresAt > now && this.pageTokens.size < MAX_PAGE_TOKENS) {
        break;
      }
      this.pageTokens.delete(oldKey);
    }
    this.pageTokens.set(key, {
      token,
      expiresAt: now + SERPAPI_PAGE_TOKEN_TTL_MS,
    });
  }

  /** The jobs as listings, without repeated ids. */
  private transformJobs(
    jobs: unknown[],
    country: string | undefined,
    now: number,
  ): JobListing[] {
    const listings: JobListing[] = [];
    const ids = new Set<string>();
    for (const job of jobs) {
      if (!job || typeof job !== 'object') {
        continue;
      }
      const listing = this.normalizeJob(job as SerpApiJob, country, now);
      if (listing && !ids.has(listing.id)) {
        ids.add(listing.id);
        listings.push(listing);
      }
    }
    return listings;
  }

  /**
   * One job as a listing, or null without a title, a usable link or a
   * `job_id`. `country` is the searched Location, the fallback country of
   * an on-site job.
   */
  private normalizeJob(
    job: SerpApiJob,
    country: string | undefined,
    now: number,
  ): JobListing | null {
    const title = stringOr(job.title, '').trim();
    const url = applyUrl(job);
    const jobId = stringOr(job.job_id, '').trim();
    if (!title || !url || !jobId) {
      this.logger.debug(
        `${SERPAPI_LABEL} job without a title, a link or an id skipped`,
      );
      return null;
    }

    const location = stringOr(job.location, '').trim();
    const extensions = stringArray(job.extensions);
    const remote =
      workFromHome(job.detected_extensions) ||
      extensions.some((entry) => REMOTE_LABELS.has(normalizeLabel(entry))) ||
      location.toLowerCase() === 'anywhere';
    const description = tidyText(stringOr(job.description, ''));

    const htidocid = htidocidOf(jobId);
    if (htidocid === undefined && !SerpApiProvider.hashedIdsWarned) {
      SerpApiProvider.hashedIdsWarned = true;
      this.logger.warn(
        `${SERPAPI_LABEL}: a job_id did not decode to an htidocid; such ids fall back to a hash of job_id, which changes between searches (warned once)`,
      );
    }

    const listing: JobListing = {
      id: htidocid ?? serpApiJobId(jobId),
      title,
      company: stringOr(job.company_name, '').trim() || 'Unknown Company',
      description: capDescription(description || 'No description available.'),
      url,
      location: remote ? remoteLocationText('unknown', []) : location,
      isRemote: remote,
      employmentType: firstKnownLabel(extensions, EMPLOYMENT_TYPES),
      postedDate: serpApiPostedDate(extensions, now) ?? new Date(Number.NaN),
      source: SERPAPI_SOURCE,
    };
    if (remote) {
      listing.remoteScope = 'unknown';
    } else {
      const onSite = onSiteCountry(location, country);
      if (onSite) {
        listing.country = onSite;
        listing.location = location || countryName(onSite);
      }
    }
    return listing;
  }
}

/** `search_metadata.status` of a response, when it has one. */
function searchStatus(response: SerpApiSearchResponse | undefined): unknown {
  const metadata = response?.search_metadata;
  return metadata && typeof metadata === 'object'
    ? (metadata as { status?: unknown }).status
    : undefined;
}

/** `serpapi_pagination.next_page_token` of a response, when non-blank. */
function nextPageToken(response: SerpApiSearchResponse): string | undefined {
  const pagination = response.serpapi_pagination;
  const token =
    pagination && typeof pagination === 'object'
      ? (pagination as { next_page_token?: unknown }).next_page_token
      : undefined;
  return typeof token === 'string' && token.trim() !== '' ? token : undefined;
}

/** Whether `detected_extensions.work_from_home` is true. */
function workFromHome(detected: unknown): boolean {
  return (
    !!detected &&
    typeof detected === 'object' &&
    (detected as { work_from_home?: unknown }).work_from_home === true
  );
}

/**
 * The link of a job: the first `apply_options[].link` that is an http(s)
 * URL, without its `utm_*` parameters, else `share_link` (the Google Jobs
 * panel); empty when neither is usable.
 */
function applyUrl(job: SerpApiJob): string {
  const options: unknown[] = Array.isArray(job.apply_options)
    ? job.apply_options
    : [];
  for (const option of options) {
    const link = httpUrlOrEmpty(
      option && typeof option === 'object'
        ? (option as { link?: unknown }).link
        : undefined,
    );
    if (link) {
      return withoutUtmParams(link);
    }
  }
  return httpUrlOrEmpty(job.share_link);
}

/** `url` (an http(s) URL) without its `utm_*` query parameters. */
function withoutUtmParams(url: string): string {
  const parsed = new URL(url);
  for (const name of [...parsed.searchParams.keys()]) {
    if (name.toLowerCase().startsWith('utm_')) {
      parsed.searchParams.delete(name);
    }
  }
  return parsed.toString();
}

/**
 * The `location` and `gl` that place a search in `country`: its plain
 * English name ({@link searchCountryName}) unless SerpApi has no Country
 * location for it ({@link NO_SERPAPI_COUNTRY_LOCATION}), and its code when
 * Google Jobs supports it ({@link GOOGLE_JOBS_COUNTRIES}); empty when
 * neither applies.
 */
function countryTarget(country: string): { location?: string; gl?: string } {
  const gl = country.toLowerCase();
  return {
    ...(NO_SERPAPI_COUNTRY_LOCATION.has(country)
      ? {}
      : { location: searchCountryName(country) }),
    ...(GOOGLE_JOBS_COUNTRY_SET.has(gl) ? { gl } : {}),
  };
}

/**
 * The country of an on-site job, from the last comma part of its
 * location: the country it names ("Lima, Peru" is PE); none for a part
 * of two Latin letters, a state or province code ("Austin, TX", "Toronto,
 * ON"), except "US" and "UK"; else the searched `country` (a town name,
 * or no location).
 */
function onSiteCountry(
  location: string,
  country: string | undefined,
): string | undefined {
  const last = location.split(',').pop()?.trim() ?? '';
  if (/^[a-z]{2}$/i.test(last)) {
    return /^(?:US|UK)$/i.test(last)
      ? (countryCodeFromName(last) ?? undefined)
      : undefined;
  }
  return countryCodeFromName(last) ?? country;
}

/** Plain text tidied: line ends trimmed, at most one blank line in a row. */
function tidyText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `plan_renewal_date` ("2026-11-14", UTC) as epoch ms; undefined when not a date. */
function renewalTime(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const time = Date.parse(value.trim());
  return Number.isFinite(time) ? time : undefined;
}
