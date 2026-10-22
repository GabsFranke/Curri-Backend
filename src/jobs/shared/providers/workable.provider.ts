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
  isCountryCode,
  searchCountryName,
} from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';
import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  capDescription,
  firstKnownLabel,
  newestDate,
  remoteLocationText,
  stringArray,
  stringOr,
} from '../postings/listing-normalizers';
import { htmlToText } from './html-text.util';
import {
  ProviderHttpClient,
  readNonNegativeInt,
} from './http/provider-http-client';
import { httpUrlOrEmpty } from './safe-url.util';

/** Top level of `GET /api/v1/jobs` (undocumented, see {@link WorkableProvider}). */
interface WorkableSearchResponse {
  totalSize?: unknown;
  nextPageToken?: unknown;
  jobs?: unknown;
}

/** One job of a search response; every field is read defensively. */
interface WorkableJob {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  requirementsSection?: unknown;
  benefitsSection?: unknown;
  employmentType?: unknown;
  /** "TELECOMMUTE" for a remote job, then "City, Region, Country" entries. */
  locations?: unknown;
  location?: { city?: unknown; subregion?: unknown; countryName?: unknown };
  /** `remote`, `hybrid` or `on_site`. */
  workplace?: unknown;
  created?: unknown;
  url?: unknown;
  company?: { title?: unknown };
}

/** Source id of every listing this provider returns. */
export const WORKABLE_SOURCE = 'workable';

/** Name credited next to Workable's jobs. */
export const WORKABLE_ATTRIBUTION_NAME = 'Workable';

/** Full descriptions are kept, capped at this many characters. */
export const WORKABLE_MAX_DESCRIPTION_LENGTH = MAX_LISTING_DESCRIPTION_LENGTH;

/**
 * Paging of a search: 20 jobs a page (the API's page size), at most 3
 * pages (`JOBS_MAX_PAGES_PER_QUERY` caps it lower by default).
 */
export const WORKABLE_PAGING: ProviderPaging = { pageSize: 20, maxPages: 3 };

/**
 * How long the `nextPageToken` of a page is kept to read the page after
 * it: the search service reads later pages within one search run.
 */
export const WORKABLE_PAGE_TOKEN_TTL_MS = 30 * 60 * 1000;

/** Most page tokens kept; the oldest are dropped past it. */
const MAX_PAGE_TOKENS = 500;

const DEFAULT_BASE_URL = 'https://jobs.workable.com';
const SEARCH_PATH = '/api/v1/jobs';

/**
 * Default minimum gap between request starts. jobs.workable.com publishes
 * no rate limit and sends no rate-limit headers; apply.workable.com
 * answered 429 after about 93 requests 2.2 s apart (none 5 s apart), so a
 * search's pages are spaced out, and a 429 pauses every request for its
 * `Retry-After` (default 60 s). Override the gap with
 * `WORKABLE_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 2000;

/** The `locations[]` entry that marks a remote job, not a place. */
const TELECOMMUTE = 'telecommute';

/** Employment types by normalized label; any other label maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contractor: 'CONTRACTOR',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/**
 * The country codes of a remote job's `locations[]`: each entry but
 * `TELECOMMUTE` read by its last comma part as a country name ("São Paulo,
 * São Paulo, Brazil" is BR), sorted, without repeats.
 */
export function workableCountryCodes(locations: unknown): string[] {
  const codes = new Set<string>();
  for (const entry of stringArray(locations)) {
    if (entry.trim().toLowerCase() === TELECOMMUTE) {
      continue;
    }
    const code = countryCodeFromName(entry.split(',').pop() ?? '');
    if (code) {
      codes.add(code);
    }
  }
  return [...codes].sort();
}

/**
 * Workable job search provider (no key).
 *
 * `search` calls `GET https://jobs.workable.com/api/v1/jobs`, the
 * cross-company search behind the jobs.workable.com board. It is
 * UNDOCUMENTED: the user chose it on 2026-10-14 over the documented
 * per-company widget, and it can change or disappear without notice. It
 * takes `query` (sent as typed; results are relevance-ranked, neither
 * strict AND nor plain OR: after the jobs that match every word come jobs
 * that match one, even in the description only: "frontend junior"
 * answered "Remote Public Accountant for an Accounting Firm", hence
 * {@link looseSearch}: a search keeps only the jobs whose title has a
 * query word), `location` (an English country name, see
 * {@link searchCountryName}) for
 * `filters.country` and `workplace=remote` for `filters.remote`, and
 * answers pages of 20 with a `nextPageToken`. `searchPage` reads later
 * pages ({@link WORKABLE_PAGING}) with the token the page before returned,
 * kept in memory {@link WORKABLE_PAGE_TOKEN_TTL_MS} long by query, filters
 * and page; without one it answers an empty last page. `getJob` always
 * returns null: the public detail page reads the stored posting.
 *
 * The description joins `description`, `requirementsSection` and
 * `benefitsSection`. A remote job is restricted to the countries of its
 * `locations[]` ({@link workableCountryCodes}), else of unknown reach; a
 * hybrid or on-site job carries its `location.countryName` country.
 * Listings link to the job page on jobs.workable.com with Workable
 * credited ({@link attributionName}); no terms cover this endpoint, hence
 * `syndicationAllowed: false`.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `WORKABLE_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class WorkableProvider implements JobProvider {
  readonly source = WORKABLE_SOURCE;
  readonly attributionName = WORKABLE_ATTRIBUTION_NAME;
  readonly syndicationAllowed = false;
  readonly looseSearch = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly paging = WORKABLE_PAGING;

  private readonly logger = new LoggerService(WorkableProvider.name);
  private readonly http: ProviderHttpClient;
  /** Page tokens by {@link pageKey}, until `expiresAt` (epoch ms). */
  private readonly pageTokens = new Map<
    string,
    { token: string; expiresAt: number }
  >();

  constructor() {
    this.http = new ProviderHttpClient({
      source: WORKABLE_SOURCE,
      label: 'Workable API',
      baseURL: DEFAULT_BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.WORKABLE_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    });
  }

  /**
   * Search jobs via the Workable job search.
   *
   * @param query - Query text; `filters.country` (ISO code) narrows it to
   *   jobs in that country, `filters.remote` to remote jobs
   * @param options - Abort signal and deadline; an aborted call stops
   *   retrying, and a request that could not start by the deadline is not
   *   queued
   * @returns Normalized listings of the first page
   * @throws JobProviderError when the API fails after the retry, the
   *   request queue refuses the call, or the response has an unexpected
   *   shape
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * One page of {@link search} (`page` 1-based). A page after the first is
   * read with the `nextPageToken` of the page before; without that token
   * (never read, or expired) it is an empty last page, without a request.
   * `hasMore` is whether the page has a `nextPageToken`. `newestPostedAt`
   * is the newest raw `created`.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    const params: Record<string, string> = { query: query.query.trim() };
    const country = query.filters?.country;
    if (isCountryCode(country)) {
      params.location = searchCountryName(country);
    }
    if (query.filters?.remote === true) {
      params.workplace = 'remote';
    }
    if (page > 1) {
      const token = this.pageToken(params, page);
      if (!token) {
        this.logger.debug(
          `Workable "${params.query}" page ${page} not read: no page token`,
        );
        return { listings: [], hasMore: false };
      }
      params.pageToken = token;
    }

    const response = await this.http.get<WorkableSearchResponse>(
      SEARCH_PATH,
      params,
      callOptions,
    );
    const jobs = response?.jobs;
    if (!Array.isArray(jobs)) {
      this.logger.warn('Workable API returned unexpected response structure');
      throw new JobProviderError(
        WORKABLE_SOURCE,
        'invalid_response',
        'Workable API returned unexpected response structure',
      );
    }

    const next = response.nextPageToken;
    const hasMore = typeof next === 'string' && next.trim() !== '';
    if (hasMore) {
      this.keepPageToken(params, page + 1, next);
    }
    const listings: JobListing[] = [];
    for (const job of jobs as unknown[]) {
      if (job && typeof job === 'object') {
        const listing = this.normalizeJob(job as WorkableJob);
        if (listing) {
          listings.push(listing);
        }
      }
    }
    if (jobs.length > 0 && listings.length === 0) {
      // A changed job shape, not "nothing matched": fail, so it is not query-logged.
      const reason = `none of the ${jobs.length} jobs of the page could be read`;
      this.logger.warn(`Workable API: ${reason}`);
      throw new JobProviderError(
        WORKABLE_SOURCE,
        'invalid_response',
        `Workable API: ${reason}`,
      );
    }
    const newestPostedAt = newestDate(
      (jobs as unknown[]).map((job) =>
        job && typeof job === 'object'
          ? parseDate((job as WorkableJob).created)
          : undefined,
      ),
    );
    return newestPostedAt
      ? { listings, hasMore, newestPostedAt }
      : { listings, hasMore };
  }

  /** Workable's search has no single-job endpoint here: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /** The kept token to read `page` of the search `params`, when fresh. */
  private pageToken(
    params: Record<string, string>,
    page: number,
  ): string | undefined {
    const key = pageKey(params, page);
    const kept = this.pageTokens.get(key);
    if (kept && kept.expiresAt > Date.now()) {
      return kept.token;
    }
    this.pageTokens.delete(key);
    return undefined;
  }

  /**
   * Keeps `token` to read `page` of the search `params`, dropping expired
   * tokens, and the oldest past {@link MAX_PAGE_TOKENS}.
   */
  private keepPageToken(
    params: Record<string, string>,
    page: number,
    token: string,
  ): void {
    const now = Date.now();
    for (const [key, kept] of this.pageTokens) {
      if (kept.expiresAt <= now) {
        this.pageTokens.delete(key);
      }
    }
    const key = pageKey(params, page);
    this.pageTokens.delete(key);
    for (const oldest of this.pageTokens.keys()) {
      if (this.pageTokens.size < MAX_PAGE_TOKENS) {
        break;
      }
      this.pageTokens.delete(oldest);
    }
    this.pageTokens.set(key, {
      token,
      expiresAt: now + WORKABLE_PAGE_TOKEN_TTL_MS,
    });
  }

  /**
   * One job as a listing, or null for a job without an id, a title or a
   * job page URL.
   */
  private normalizeJob(job: WorkableJob): JobListing | null {
    const id = stringOr(job.id, '').trim();
    const title = stringOr(job.title, '').trim();
    const url = httpUrlOrEmpty(job.url);
    if (!id || !title || !url) {
      this.logger.debug(
        `Workable job without an id, a title or a URL skipped: ${String(job.id)}`,
      );
      return null;
    }

    const listing: JobListing = {
      id,
      title,
      company: stringOr(job.company?.title, '').trim() || 'Unknown Company',
      description: capDescription(
        workableDescription(job) || 'No description available.',
      ),
      url,
      location: '',
      employmentType: firstKnownLabel(job.employmentType, EMPLOYMENT_TYPES),
      postedDate: parseDate(job.created) ?? new Date(Number.NaN),
      source: WORKABLE_SOURCE,
    };

    const workplace = stringOr(job.workplace, '').trim().toLowerCase();
    if (workplace === 'remote') {
      const codes = workableCountryCodes(job.locations);
      const scope = codes.length > 0 ? 'restricted' : 'unknown';
      listing.isRemote = true;
      listing.remoteScope = scope;
      listing.locationRestrictions = codes;
      listing.location = remoteLocationText(scope, codes);
      return listing;
    }

    const place = officeLocationText(job);
    listing.location = workplace === 'hybrid' ? `Hybrid: ${place}` : place;
    if (workplace === 'hybrid' || workplace === 'on_site') {
      listing.isRemote = false;
    }
    const country = countryCodeFromName(
      stringOr(job.location?.countryName, ''),
    );
    if (country) {
      listing.country = country;
    }
    return listing;
  }
}

/** The key of a kept page token: the search's parameters and the page. */
function pageKey(params: Record<string, string>, page: number): string {
  return [
    params.query.toLowerCase(),
    params.location ?? '',
    params.workplace ?? '',
    String(page),
  ].join('|');
}

/**
 * The plain-text description: `description`, then `requirementsSection`
 * and `benefitsSection` under the headings jobs.workable.com shows them
 * with, each section only when it has text.
 */
function workableDescription(job: WorkableJob): string {
  const description = htmlToText(stringOr(job.description, ''));
  const requirements = htmlToText(stringOr(job.requirementsSection, ''));
  const benefits = htmlToText(stringOr(job.benefitsSection, ''));
  return [
    description,
    requirements ? `Requirements\n\n${requirements}` : '',
    benefits ? `Benefits\n\n${benefits}` : '',
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

/**
 * The office location line: the first `locations[]` place ("Athens,
 * Attica, Greece"), else `location` city, subregion and country joined.
 */
function officeLocationText(job: WorkableJob): string {
  const place = stringArray(job.locations).find(
    (entry) => entry.trim().toLowerCase() !== TELECOMMUTE,
  );
  if (place) {
    return place.trim();
  }
  return [
    job.location?.city,
    job.location?.subregion,
    job.location?.countryName,
  ]
    .map((part) => stringOr(part, '').trim())
    .filter((part) => part !== '')
    .join(', ');
}

/** An ISO 8601 date-time (`created`) as a Date; undefined when unreadable. */
function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const date = new Date(value.trim());
  return Number.isNaN(date.getTime()) ? undefined : date;
}
