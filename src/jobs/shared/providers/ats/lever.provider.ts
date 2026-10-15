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
import { JobProviderError } from '../../errors/job-errors';
import { FeedCache, FeedMissingError } from '../feed-cache';
import { FEED_PAGING, FeedJob, searchFeeds } from '../feed-provider.util';
import {
  ProviderHttpClient,
  readNonNegativeInt,
} from '../http/provider-http-client';
import {
  ATS_COMPANIES,
  AtsCompany,
  atsCompanyName,
  atsSlugs,
} from './ats-companies';
import {
  LEVER_SOURCE,
  LeverPosting,
  leverPostingListing,
} from './lever.mapping';

/**
 * How long a company's postings stay fresh when `LEVER_FEED_TTL_MS` is
 * unset or invalid: company boards change a few times a day at most.
 */
export const DEFAULT_LEVER_FEED_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Query-log freshness: matching runs on the cached postings, so a search
 * costs no request and can be repeated often.
 */
export const LEVER_QUERY_LOG_TTL_MS = 60 * 60 * 1000;

/** Prefix of a company in `ATS_COMPANIES.lever` whose account is on Lever's EU site. */
export const LEVER_EU_PREFIX = 'eu:';

const GLOBAL_BASE_URL = 'https://api.lever.co';
const EU_BASE_URL = 'https://api.eu.lever.co';

/**
 * Default minimum gap between request starts, per host; override with
 * `LEVER_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 500;

/**
 * Lever job board provider (free public API, no key): the postings of the
 * companies in `ATS_COMPANIES.lever`.
 *
 * Lever has no search across companies, so each company's postings are
 * read whole, descriptions included (`GET /v0/postings/{company}?mode=json`,
 * on `api.eu.lever.co` for an `eu:<slug>` entry), into a {@link FeedCache}
 * that keeps them {@link DEFAULT_LEVER_FEED_TTL_MS} long, and searched on
 * our side ({@link searchFeeds}): a job matches when its title has every
 * word of the query. A company that answers 404 is skipped (and logged)
 * for a day. `getJob` always returns null: the public detail page reads
 * the stored posting.
 *
 * A posting whose `workplaceType` is remote is open to the countries of its
 * `country` and of its `categories.allLocations`; a hybrid or on-site one
 * is in its `country`. `salaryRange` is annualized by its `interval`
 * ({@link leverPostingListing}, shared with the board index). The terms
 * name no attribution and say nothing about syndication, hence
 * `syndicationAllowed: false`.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `LEVER_FEED_TTL_MS`: how long a company's postings stay fresh
 *   (default {@link DEFAULT_LEVER_FEED_TTL_MS})
 * - `LEVER_MIN_INTERVAL_MS`: minimum gap between request starts, per host
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class LeverProvider implements JobProvider {
  readonly source = LEVER_SOURCE;
  readonly syndicationAllowed = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs = LEVER_QUERY_LOG_TTL_MS;
  readonly paging = FEED_PAGING;

  private readonly logger = new LoggerService(LeverProvider.name);
  /** The global site's client. */
  private readonly http: ProviderHttpClient;
  /** The EU site's client. */
  private readonly euHttp: ProviderHttpClient;
  private readonly companies: readonly AtsCompany[] = ATS_COMPANIES.lever;
  private readonly feeds: FeedCache<readonly FeedJob[]>;

  constructor() {
    const ttl = readNonNegativeInt(
      process.env.LEVER_FEED_TTL_MS,
      DEFAULT_LEVER_FEED_TTL_MS,
    );
    this.feeds = new FeedCache({
      ttlMs: ttl > 0 ? ttl : DEFAULT_LEVER_FEED_TTL_MS,
    });
    const minIntervalMs = readNonNegativeInt(
      process.env.LEVER_MIN_INTERVAL_MS,
      DEFAULT_MIN_INTERVAL_MS,
    );
    this.http = new ProviderHttpClient({
      source: LEVER_SOURCE,
      label: 'Lever API',
      baseURL: GLOBAL_BASE_URL,
      logger: this.logger,
      minIntervalMs,
      // An unknown board: logged once by the feed search.
      expectedStatuses: [404],
    });
    this.euHttp = new ProviderHttpClient({
      source: LEVER_SOURCE,
      label: 'Lever EU API',
      baseURL: EU_BASE_URL,
      logger: this.logger,
      minIntervalMs,
      // An unknown board: logged once by the feed search.
      expectedStatuses: [404],
    });
    if (atsSlugs(this.companies).length === 0) {
      this.logger.warn(
        'Lever: ATS_COMPANIES.lever lists no company; its searches find nothing',
      );
    }
  }

  /**
   * Search the postings of every configured company.
   *
   * @param query - Query text; `filters.country` keeps remote jobs open to
   *   that country and on-site jobs in it, `filters.remote` remote jobs
   * @param options - Abort signal and deadline: companies not loaded by
   *   then are skipped this time and keep loading; an expired company is
   *   answered stale at once while it reloads
   * @returns Matching listings, newest first. Through {@link searchPage}
   *   the answer is `incomplete` when a company still loading or failed was
   *   left out (a missing one, answering 404, does not count), so the
   *   search service keeps it unlogged
   * @throws JobProviderError `http` when every company failed to load;
   *   `timeout` when no company was loaded by the deadline (they keep
   *   loading for the next search)
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * {@link search} as its one page ({@link FEED_PAGING}): `incomplete`
   * when it left out companies still loading or failed. A later page is empty.
   */
  async searchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    const { page, ...callOptions } = options;
    if (page > FEED_PAGING.maxPages) {
      return { listings: [], hasMore: false };
    }
    return searchFeeds({
      source: LEVER_SOURCE,
      label: 'Lever',
      keys: atsSlugs(this.companies),
      cache: this.feeds,
      load: (entry) => this.loadCompany(entry),
      query,
      options: callOptions,
      logger: this.logger,
    });
  }

  /** Lever postings are read whole: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The postings of one company (`<slug>`, or `eu:<slug>` on the EU site)
   * as feed jobs, skipping postings without an id, a title or a URL.
   *
   * @throws FeedMissingError when the company answers 404
   * @throws JobProviderError when the request fails, or (`invalid_response`)
   *   when the response is not an array or none of its postings can be read
   */
  private async loadCompany(entry: string): Promise<readonly FeedJob[]> {
    const eu = entry.toLowerCase().startsWith(LEVER_EU_PREFIX);
    const slug = eu ? entry.slice(LEVER_EU_PREFIX.length).trim() : entry;
    let postings: unknown;
    try {
      postings = await (eu ? this.euHttp : this.http).get<unknown>(
        `/v0/postings/${encodeURIComponent(slug)}`,
        { mode: 'json' },
      );
    } catch (error) {
      if (error instanceof JobProviderError && error.status === 404) {
        throw new FeedMissingError('HTTP 404');
      }
      throw error;
    }

    if (!Array.isArray(postings)) {
      throw new JobProviderError(
        LEVER_SOURCE,
        'invalid_response',
        `Lever company "${entry}" returned unexpected response structure`,
      );
    }
    const company = atsCompanyName(this.companies, entry, slug);
    const feed: FeedJob[] = [];
    for (const posting of postings as unknown[]) {
      const listing =
        posting && typeof posting === 'object'
          ? this.normalizePosting(posting as LeverPosting, company)
          : null;
      if (listing) {
        feed.push({ listing });
      }
    }
    if (postings.length > 0 && feed.length === 0) {
      // A changed posting shape, not an empty board.
      throw new JobProviderError(
        LEVER_SOURCE,
        'invalid_response',
        `Lever company "${entry}": none of its ${postings.length} postings could be read`,
      );
    }
    return feed;
  }

  /**
   * One posting as a listing ({@link leverPostingListing}), or null for a
   * posting without an id, a title or a posting page URL.
   */
  private normalizePosting(
    posting: LeverPosting,
    company: string,
  ): JobListing | null {
    const listing = leverPostingListing(posting, company);
    if (!listing) {
      this.logger.debug(
        `Lever posting without an id, a title or a URL skipped: ${String(posting.id)}`,
      );
    }
    return listing;
  }
}
