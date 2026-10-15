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
import { ASHBY_SOURCE, AshbyJob, ashbyJobListing } from './ashby.mapping';

/**
 * Top level of `GET /posting-api/job-board/{name}`.
 *
 * @see https://developers.ashbyhq.com/docs/public-job-posting-api
 */
interface AshbyBoardResponse {
  jobs?: unknown;
}

/**
 * How long a board stays fresh when `ASHBY_FEED_TTL_MS` is unset or
 * invalid: company boards change a few times a day at most.
 */
export const DEFAULT_ASHBY_FEED_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Query-log freshness: matching runs on the cached boards, so a search
 * costs no request and can be repeated often.
 */
export const ASHBY_QUERY_LOG_TTL_MS = 60 * 60 * 1000;

const BASE_URL = 'https://api.ashbyhq.com';

/**
 * Default minimum gap between request starts; override with
 * `ASHBY_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 500;

/**
 * Ashby job board provider (free public API, no key): the boards of the
 * companies in `ATS_COMPANIES.ashby`.
 *
 * Ashby has no search across companies, so each board is read whole,
 * descriptions and compensation included
 * (`GET /posting-api/job-board/{name}?includeCompensation=true`), into a
 * {@link FeedCache} that keeps it {@link DEFAULT_ASHBY_FEED_TTL_MS} long,
 * and searched on our side ({@link searchFeeds}): a job matches when its
 * title has every word of the query. Unlisted jobs (`isListed: false`) are
 * left out. A board that answers 404 is skipped (and logged) for a day.
 * `getJob` always returns null: the public detail page reads the stored
 * posting.
 *
 * A job is remote when its `workplaceType` is Remote (`isRemote` is not
 * read: it is true on many hybrid jobs). A remote job is open to the
 * countries and regions of its address, its secondary locations' addresses
 * and its `location` text; a hybrid or on-site one is in its address
 * country. The salary is the yearly one ({@link ashbyJobListing}, shared
 * with the board index). The terms name no attribution and say nothing
 * about syndication, hence `syndicationAllowed: false`.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `ASHBY_FEED_TTL_MS`: how long a board stays fresh
 *   (default {@link DEFAULT_ASHBY_FEED_TTL_MS})
 * - `ASHBY_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class AshbyProvider implements JobProvider {
  readonly source = ASHBY_SOURCE;
  readonly syndicationAllowed = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs = ASHBY_QUERY_LOG_TTL_MS;
  readonly paging = FEED_PAGING;

  private readonly logger = new LoggerService(AshbyProvider.name);
  private readonly http: ProviderHttpClient;
  private readonly companies: readonly AtsCompany[] = ATS_COMPANIES.ashby;
  private readonly feeds: FeedCache<readonly FeedJob[]>;

  constructor() {
    const ttl = readNonNegativeInt(
      process.env.ASHBY_FEED_TTL_MS,
      DEFAULT_ASHBY_FEED_TTL_MS,
    );
    this.feeds = new FeedCache({
      ttlMs: ttl > 0 ? ttl : DEFAULT_ASHBY_FEED_TTL_MS,
    });
    this.http = new ProviderHttpClient({
      source: ASHBY_SOURCE,
      label: 'Ashby API',
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.ASHBY_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      // An unknown board: logged once by the feed search.
      expectedStatuses: [404],
    });
    if (atsSlugs(this.companies).length === 0) {
      this.logger.warn(
        'Ashby: ATS_COMPANIES.ashby lists no company; its searches find nothing',
      );
    }
  }

  /**
   * Search the jobs of every configured board.
   *
   * @param query - Query text; `filters.country` keeps remote jobs open to
   *   that country and on-site jobs in it, `filters.remote` remote jobs
   * @param options - Abort signal and deadline: boards not loaded by then
   *   are skipped this time and keep loading; an expired board is answered
   *   stale at once while it reloads
   * @returns Matching listings, newest first. Through {@link searchPage}
   *   the answer is `incomplete` when a board still loading or failed was
   *   left out (a missing one, answering 404, does not count), so the
   *   search service keeps it unlogged
   * @throws JobProviderError `http` when every board failed to load;
   *   `timeout` when no board was loaded by the deadline (they keep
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
   * when it left out boards still loading or failed. A later page is empty.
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
      source: ASHBY_SOURCE,
      label: 'Ashby',
      keys: atsSlugs(this.companies),
      cache: this.feeds,
      load: (name) => this.loadBoard(name),
      query,
      options: callOptions,
      logger: this.logger,
    });
  }

  /** Ashby boards are read whole: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The listed jobs of one board as feed jobs, skipping jobs without an id,
   * a title or a job page URL.
   *
   * @throws FeedMissingError when the board answers 404
   * @throws JobProviderError when the request fails, or (`invalid_response`)
   *   when `jobs` is not an array or none of its listed jobs can be read
   */
  private async loadBoard(name: string): Promise<readonly FeedJob[]> {
    let response: AshbyBoardResponse;
    try {
      response = await this.http.get<AshbyBoardResponse>(
        `/posting-api/job-board/${encodeURIComponent(name)}`,
        { includeCompensation: 'true' },
      );
    } catch (error) {
      if (error instanceof JobProviderError && error.status === 404) {
        throw new FeedMissingError('HTTP 404');
      }
      throw error;
    }

    const jobs = response?.jobs;
    if (!Array.isArray(jobs)) {
      throw new JobProviderError(
        ASHBY_SOURCE,
        'invalid_response',
        `Ashby board "${name}" returned unexpected response structure`,
      );
    }
    const company = atsCompanyName(this.companies, name);
    const feed: FeedJob[] = [];
    let listed = 0;
    for (const job of jobs as unknown[]) {
      if (!job || typeof job !== 'object') {
        listed += 1;
        continue;
      }
      if ((job as AshbyJob).isListed === false) {
        continue;
      }
      listed += 1;
      const listing = this.normalizeJob(job as AshbyJob, company);
      if (listing) {
        feed.push({ listing });
      }
    }
    if (listed > 0 && feed.length === 0) {
      // A changed job shape, not an empty board (unlisted jobs aside).
      throw new JobProviderError(
        ASHBY_SOURCE,
        'invalid_response',
        `Ashby board "${name}": none of its ${listed} listed jobs could be read`,
      );
    }
    return feed;
  }

  /**
   * One job as a listing ({@link ashbyJobListing}), or null for a job
   * without an id, a title or a job page URL.
   */
  private normalizeJob(job: AshbyJob, company: string): JobListing | null {
    const listing = ashbyJobListing(job, company);
    if (!listing) {
      this.logger.debug(
        `Ashby job without an id, a title or a URL skipped: ${String(job.id)}`,
      );
    }
    return listing;
  }
}
