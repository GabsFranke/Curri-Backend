import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderSearchFilter,
} from '../../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../../types/job.types';
import { isCountryCode } from '../../countries/countries.util';
import { JobProviderError } from '../../errors/job-errors';
import {
  capDescription,
  firstKnownLabel,
  remoteLocationText,
  stringOr,
} from '../../postings/listing-normalizers';
import { FeedCache, FeedMissingError } from '../feed-cache';
import { FEED_PAGING, FeedJob, searchFeeds } from '../feed-provider.util';
import { htmlToText } from '../html-text.util';
import {
  ProviderHttpClient,
  readNonNegativeInt,
} from '../http/provider-http-client';
import { httpUrlOrEmpty } from '../safe-url.util';
import {
  ATS_COMPANIES,
  AtsCompany,
  atsCompanyName,
  atsSlugs,
} from './ats-companies';

/**
 * One page of `GET /v1/companies/{id}/postings`.
 *
 * @see https://developers.smartrecruiters.com/docs/posting-api
 */
interface SmartRecruitersPage {
  offset?: unknown;
  limit?: unknown;
  totalFound?: unknown;
  content?: unknown;
}

/** One posting of a page (no description); every field is read defensively. */
interface SmartRecruitersPosting {
  id?: unknown;
  name?: unknown;
  releasedDate?: unknown;
  location?: unknown;
  company?: unknown;
  typeOfEmployment?: unknown;
}

/** `GET /v1/companies/{id}/postings/{postingId}`, the parts read. */
interface SmartRecruitersDetail {
  postingUrl?: unknown;
  jobAd?: unknown;
}

/** What a posting's detail adds to its listing. */
interface PostingDetail {
  description: string;
  url: string;
}

/** Source id of every listing this provider returns. */
export const SMARTRECRUITERS_SOURCE = 'smartrecruiters';

/**
 * How long a company's remote postings stay fresh when
 * `SMARTRECRUITERS_FEED_TTL_MS` is unset or invalid: company boards change
 * a few times a day at most.
 */
export const DEFAULT_SMARTRECRUITERS_FEED_TTL_MS = 6 * 60 * 60 * 1000;

/** How long a posting's detail (description and URL) is kept. */
export const SMARTRECRUITERS_DETAIL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Query-log freshness: matching runs on the cached postings, so a search
 * costs few requests and can be repeated often.
 */
export const SMARTRECRUITERS_QUERY_LOG_TTL_MS = 60 * 60 * 1000;

/**
 * Most details read for one search when `SMARTRECRUITERS_MAX_DETAILS` is
 * unset or invalid: each is a request, spaced like the others.
 */
export const DEFAULT_SMARTRECRUITERS_MAX_DETAILS = 20;

/** Postings per page: the API's default and largest page. */
export const SMARTRECRUITERS_PAGE_SIZE = 100;

/** Most pages read per company. */
export const SMARTRECRUITERS_MAX_PAGES = 5;

const BASE_URL = 'https://api.smartrecruiters.com';

/**
 * Default minimum gap between request starts. SmartRecruiters sent no
 * rate-limit headers and no 429 in a live check (about 194 requests 2.2 s
 * apart); override with `SMARTRECRUITERS_MIN_INTERVAL_MS` (0 disables
 * spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 1000;

/** The `jobAd.sections` that make the description, in order. */
const DESCRIPTION_SECTIONS = [
  'jobDescription',
  'qualifications',
  'additionalInformation',
] as const;

/** Employment types by normalized `typeOfEmployment.label`; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

/**
 * The plain text of a posting's detail: its job description,
 * qualifications and additional information sections, a blank line apart
 * (the company description is left out).
 */
export function smartRecruitersDetailText(detail: unknown): string {
  const sections = (
    (detail as SmartRecruitersDetail | null)?.jobAd as {
      sections?: unknown;
    } | null
  )?.sections as Record<string, unknown> | null | undefined;
  return DESCRIPTION_SECTIONS.map((name) =>
    htmlToText(
      stringOr((sections?.[name] as { text?: unknown } | null)?.text, ''),
    ),
  )
    .filter((text) => text !== '')
    .join('\n\n');
}

/**
 * SmartRecruiters job board provider (free public API, no key): the remote
 * postings of the companies in `ATS_COMPANIES.smartrecruiters`.
 *
 * Only remote postings are read: on-site ones are many (Bosch lists about
 * 5,000) and each description costs a request. Each company's remote
 * postings are read as a slim list
 * (`GET /v1/companies/{id}/postings?locationType=REMOTE`, pages of
 * {@link SMARTRECRUITERS_PAGE_SIZE}, at most {@link SMARTRECRUITERS_MAX_PAGES})
 * into a {@link FeedCache} that keeps it
 * {@link DEFAULT_SMARTRECRUITERS_FEED_TTL_MS} long, and searched on our side
 * ({@link searchFeeds}): a posting matches when its name has every word of
 * the query. The list has no descriptions, so the matches, newest first
 * and at most `SMARTRECRUITERS_MAX_DETAILS` per search, are completed from
 * their detail (`GET /v1/companies/{id}/postings/{postingId}`: the
 * description and the posting page URL), kept
 * {@link SMARTRECRUITERS_DETAIL_TTL_MS} long in a second cache. A match
 * over the cap, or whose detail failed or is not loaded by the deadline,
 * is left out of the search (logged at debug, and a failed detail once at
 * warn); a detail still loading is kept for the next search. When there
 * are matches but none of their
 * details loaded (each still loading or failed), the search fails as
 * `timeout` instead of answering nothing, so the empty answer is not
 * query-logged as "nothing matched" and the next search tries again. When
 * every match is gone (its detail answers 404), the answer is empty and
 * complete. `getJob` always returns null: the public detail page reads
 * the stored posting.
 *
 * Who may apply: the posting's `location.country` when it has one, else
 * unknown. An unknown company answers 200 with no postings, so a wrong
 * slug cannot be told from a company without remote jobs: either is
 * logged at warn, once per feed TTL ("unknown or empty"). The terms name
 * no attribution and say nothing about syndication, hence
 * `syndicationAllowed: false`.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `SMARTRECRUITERS_FEED_TTL_MS`: how long a company's remote postings
 *   stay fresh (default {@link DEFAULT_SMARTRECRUITERS_FEED_TTL_MS})
 * - `SMARTRECRUITERS_MAX_DETAILS`: most details read for one search
 *   (default {@link DEFAULT_SMARTRECRUITERS_MAX_DETAILS})
 * - `SMARTRECRUITERS_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class SmartRecruitersProvider implements JobProvider {
  readonly source = SMARTRECRUITERS_SOURCE;
  readonly syndicationAllowed = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs = SMARTRECRUITERS_QUERY_LOG_TTL_MS;
  readonly paging = FEED_PAGING;

  private readonly logger = new LoggerService(SmartRecruitersProvider.name);
  private readonly http: ProviderHttpClient;
  private readonly companies: readonly AtsCompany[] =
    ATS_COMPANIES.smartrecruiters;
  /**
   * Each company's remote postings. Until its detail is read, a posting's
   * listing has no description, and its `url` is the path of its detail.
   */
  private readonly feeds: FeedCache<readonly FeedJob[]>;
  /** Posting details by detail path. */
  private readonly details = new FeedCache<PostingDetail>({
    ttlMs: SMARTRECRUITERS_DETAIL_TTL_MS,
  });
  private readonly maxDetails: number;

  constructor() {
    const ttl = readNonNegativeInt(
      process.env.SMARTRECRUITERS_FEED_TTL_MS,
      DEFAULT_SMARTRECRUITERS_FEED_TTL_MS,
    );
    this.feeds = new FeedCache({
      ttlMs: ttl > 0 ? ttl : DEFAULT_SMARTRECRUITERS_FEED_TTL_MS,
    });
    const maxDetails = readNonNegativeInt(
      process.env.SMARTRECRUITERS_MAX_DETAILS,
      DEFAULT_SMARTRECRUITERS_MAX_DETAILS,
    );
    this.maxDetails =
      maxDetails > 0 ? maxDetails : DEFAULT_SMARTRECRUITERS_MAX_DETAILS;
    this.http = new ProviderHttpClient({
      source: SMARTRECRUITERS_SOURCE,
      label: 'SmartRecruiters API',
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.SMARTRECRUITERS_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      // A posting or company that is gone: logged once by this provider.
      expectedStatuses: [404],
    });
    if (atsSlugs(this.companies).length === 0) {
      this.logger.warn(
        'SmartRecruiters: ATS_COMPANIES.smartrecruiters lists no company; its searches find nothing',
      );
    }
  }

  /**
   * Search the remote postings of every configured company, and complete
   * the matches from their details.
   *
   * @param query - Query text; `filters.country` keeps postings open to
   *   that country (every posting is remote, so `filters.remote` keeps all)
   * @param options - Abort signal and deadline: companies and details not
   *   loaded by then are skipped this time and keep loading
   * @returns Matching listings with their details, newest first
   * @throws JobProviderError `http` when every company failed to load;
   *   `timeout` when no company loaded in time, or when postings matched
   *   but none of their details loaded in time (unless every one of them
   *   is gone)
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * {@link search} as its one page ({@link FEED_PAGING}): `incomplete`
   * when it left out a company still loading or failed, or a match whose
   * detail failed or is still loading (a posting whose detail answers 404
   * is gone, and does not count). A match over the cap of details does not
   * count either: the newest matches are always the ones read, so asking
   * again would not complete the answer. A later page is empty.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    if (page > FEED_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }
    const feedPage = await searchFeeds({
      source: SMARTRECRUITERS_SOURCE,
      label: 'SmartRecruiters',
      keys: atsSlugs(this.companies),
      cache: this.feeds,
      load: (company) => this.loadCompany(company),
      query,
      options: callOptions,
      logger: this.logger,
    });
    const matches = feedPage.listings;

    const picked = matches.slice(0, this.maxDetails);
    const { signal, deadline } = callOptions;
    const outcomes = await Promise.allSettled(
      picked.map((listing) =>
        this.details.get(
          listing.url,
          () => this.loadDetailLogged(listing.url),
          { signal, deadline },
        ),
      ),
    );

    const listings: JobListing[] = [];
    let notLoaded = 0;
    let failed = 0;
    let gone = 0;
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'rejected') {
        failed += 1;
        if (outcome.reason instanceof FeedMissingError) {
          gone += 1;
        }
      } else if (outcome.value === undefined) {
        notLoaded += 1;
      } else {
        listings.push({ ...picked[index], ...outcome.value });
      }
    });
    const overCap = matches.length - picked.length;
    if (overCap + notLoaded + failed > 0) {
      this.logger.debug(
        `SmartRecruiters "${query.query}": ${overCap} matches over the cap of ${this.maxDetails} details, ${notLoaded} details not loaded yet and ${failed} failed; left out`,
      );
    }
    if (picked.length > gone && listings.length === 0) {
      throw new JobProviderError(
        SMARTRECRUITERS_SOURCE,
        'timeout',
        `SmartRecruiters: no posting detail loaded in time (${notLoaded} still loading, ${failed} failed)`,
      );
    }
    return feedPage.incomplete || notLoaded + failed - gone > 0
      ? { listings, hasMore: false, incomplete: true }
      : { listings, hasMore: false };
  }

  /** SmartRecruiters postings are searched through their lists: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The remote postings of one company as feed jobs, page by page while
   * pages are full, skipping postings without an id or a name.
   *
   * @throws FeedMissingError when the company answers 404
   * @throws JobProviderError when a request fails, or (`invalid_response`)
   *   when a page has no `content` array or none of the postings can be
   *   read
   */
  private async loadCompany(company: string): Promise<readonly FeedJob[]> {
    const path = `/v1/companies/${encodeURIComponent(company)}/postings`;
    const postings: unknown[] = [];
    let total: number | undefined;
    for (let page = 0; page < SMARTRECRUITERS_MAX_PAGES; page += 1) {
      const response = await this.fetch<SmartRecruitersPage>(path, {
        locationType: 'REMOTE',
        limit: String(SMARTRECRUITERS_PAGE_SIZE),
        offset: String(page * SMARTRECRUITERS_PAGE_SIZE),
      });
      const content = response?.content;
      if (!Array.isArray(content)) {
        throw new JobProviderError(
          SMARTRECRUITERS_SOURCE,
          'invalid_response',
          `SmartRecruiters company "${company}" returned unexpected response structure`,
        );
      }
      postings.push(...(content as unknown[]));
      total =
        typeof response.totalFound === 'number' ? response.totalFound : total;
      if (
        content.length < SMARTRECRUITERS_PAGE_SIZE ||
        (total !== undefined && postings.length >= total)
      ) {
        break;
      }
    }
    if (total !== undefined && postings.length < total) {
      this.logger.debug(
        `SmartRecruiters company "${company}": ${postings.length} of ${total} remote postings read`,
      );
    }
    if (postings.length === 0) {
      // Read once per feed TTL, so logged once per TTL.
      this.logger.warn(
        `SmartRecruiters company "${company}": no remote postings (unknown or empty); read again after ${new Date(Date.now() + this.feeds.ttlMs).toISOString()}`,
      );
    }

    const name = atsCompanyName(this.companies, company);
    const feed: FeedJob[] = [];
    for (const posting of postings) {
      const listing =
        posting && typeof posting === 'object'
          ? this.normalizePosting(posting as SmartRecruitersPosting, path, name)
          : null;
      if (listing) {
        feed.push({ listing });
      }
    }
    if (postings.length > 0 && feed.length === 0) {
      // A changed posting shape, not a company without remote jobs.
      throw new JobProviderError(
        SMARTRECRUITERS_SOURCE,
        'invalid_response',
        `SmartRecruiters company "${company}": none of its ${postings.length} postings could be read`,
      );
    }
    return feed;
  }

  /**
   * One posting as a listing without its detail, or null for a posting
   * without an id or a name. Its `url` is the path of its detail.
   */
  private normalizePosting(
    posting: SmartRecruitersPosting,
    postingsPath: string,
    companyName: string,
  ): JobListing | null {
    const id = stringOr(posting.id, '').trim();
    const title = stringOr(posting.name, '').trim();
    if (!id || !title) {
      this.logger.debug(
        `SmartRecruiters posting without an id or a name skipped: ${String(posting.id)}`,
      );
      return null;
    }

    const code = stringOr(
      (posting.location as { country?: unknown } | null)?.country,
      '',
    )
      .trim()
      .toUpperCase();
    const restrictions = isCountryCode(code) ? [code] : [];
    const remoteScope = restrictions.length > 0 ? 'restricted' : 'unknown';
    return {
      id,
      title,
      company:
        stringOr(
          (posting.company as { name?: unknown } | null)?.name,
          '',
        ).trim() || companyName,
      description: '',
      url: `${postingsPath}/${encodeURIComponent(id)}`,
      location: remoteLocationText(remoteScope, restrictions),
      isRemote: true,
      remoteScope,
      locationRestrictions: restrictions,
      employmentType: firstKnownLabel(
        (posting.typeOfEmployment as { label?: unknown } | null)?.label,
        EMPLOYMENT_TYPES,
      ),
      postedDate: isoDate(posting.releasedDate),
      source: SMARTRECRUITERS_SOURCE,
    };
  }

  /**
   * {@link loadDetail}, logging a failure once at warn: the detail cache
   * remembers it (a missing posting for a day, another failure for 10
   * minutes), so the detail is not asked for again meanwhile.
   */
  private async loadDetailLogged(path: string): Promise<PostingDetail> {
    try {
      return await this.loadDetail(path);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      this.logger.warn(
        error instanceof FeedMissingError
          ? `SmartRecruiters: posting ${path} not found (${reason}); left out until ${new Date(Date.now() + this.details.missingTtlMs).toISOString()}`
          : `SmartRecruiters: posting ${path} detail failed to load (${reason}); left out until ${new Date(Date.now() + this.details.failureTtlMs).toISOString()}`,
      );
      throw error;
    }
  }

  /**
   * A posting's description and page URL, from its detail at `path`.
   *
   * @throws FeedMissingError when the posting answers 404
   * @throws JobProviderError when the request fails, or
   *   (`invalid_response`) when the detail has no usable posting URL
   */
  private async loadDetail(path: string): Promise<PostingDetail> {
    const detail = await this.fetch<SmartRecruitersDetail>(path, {});
    const url = httpUrlOrEmpty(detail?.postingUrl);
    if (!url) {
      throw new JobProviderError(
        SMARTRECRUITERS_SOURCE,
        'invalid_response',
        `SmartRecruiters posting ${path} has no posting URL`,
      );
    }
    return {
      url,
      description: capDescription(
        smartRecruitersDetailText(detail) || 'No description available.',
      ),
    };
  }

  /** GET `path`; a 404 is thrown as {@link FeedMissingError}. */
  private async fetch<T>(
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    try {
      return await this.http.get<T>(path, params);
    } catch (error) {
      if (error instanceof JobProviderError && error.status === 404) {
        throw new FeedMissingError('HTTP 404');
      }
      throw error;
    }
  }
}

/** An ISO 8601 date-time as a Date; an invalid Date when missing. */
function isoDate(value: unknown): Date {
  return typeof value === 'string' && value.trim() !== ''
    ? new Date(value.trim())
    : new Date(Number.NaN);
}
