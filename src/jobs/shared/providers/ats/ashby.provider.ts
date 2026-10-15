import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderSearchFilter,
} from '../../../interfaces/job-provider.interface';
import {
  JobListing,
  SalaryPeriod,
  SearchQuery,
} from '../../../types/job.types';
import { countryName } from '../../countries/countries.util';
import { JobProviderError } from '../../errors/job-errors';
import {
  annualizeSalary,
  capDescription,
  firstKnownLabel,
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
import {
  atsRemoteReach,
  atsSingleCountry,
  readAtsLocation,
} from './ats-location.util';

/**
 * Top level of `GET /posting-api/job-board/{name}`.
 *
 * @see https://developers.ashbyhq.com/docs/public-job-posting-api
 */
interface AshbyBoardResponse {
  jobs?: unknown;
}

/** One job of a board; every field is read defensively. */
interface AshbyJob {
  id?: unknown;
  title?: unknown;
  jobUrl?: unknown;
  publishedAt?: unknown;
  isListed?: unknown;
  workplaceType?: unknown;
  employmentType?: unknown;
  location?: unknown;
  secondaryLocations?: unknown;
  address?: unknown;
  descriptionPlain?: unknown;
  descriptionHtml?: unknown;
  compensation?: unknown;
}

/** One component of a job's `compensation`. */
interface AshbyCompensationComponent {
  compensationType?: unknown;
  interval?: unknown;
  currencyCode?: unknown;
  minValue?: unknown;
  maxValue?: unknown;
}

/** A job's annual salary, as listing fields. */
export interface AshbySalary {
  min?: number;
  max?: number;
  period?: SalaryPeriod;
  currency?: string;
}

/** Source id of every listing this provider returns. */
export const ASHBY_SOURCE = 'ashby';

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

/** Employment types by normalized `employmentType`; any other maps to none. */
const EMPLOYMENT_TYPES: Record<string, string> = {
  fulltime: 'FULLTIME',
  parttime: 'PARTTIME',
  contract: 'CONTRACTOR',
  temporary: 'CONTRACTOR',
  intern: 'INTERN',
};

/** The salary period kept: only yearly ranges are read. */
const ANNUAL: Record<string, number> = { year: 1 };

/**
 * A job's salary: the `Salary` component with interval `1 YEAR` of its
 * `compensation.summaryComponents`, else of its first compensation tier;
 * none when there is no such component or it has no amount.
 */
export function ashbySalary(compensation: unknown): AshbySalary {
  const { summaryComponents, compensationTiers } = (
    compensation && typeof compensation === 'object' ? compensation : {}
  ) as { summaryComponents?: unknown; compensationTiers?: unknown };
  const firstTier = Array.isArray(compensationTiers)
    ? (compensationTiers[0] as { components?: unknown } | undefined)
    : undefined;
  const components =
    Array.isArray(summaryComponents) && summaryComponents.length > 0
      ? summaryComponents
      : Array.isArray(firstTier?.components)
        ? firstTier.components
        : [];
  const salary = (components as unknown[]).find(
    (component): component is AshbyCompensationComponent =>
      !!component &&
      typeof component === 'object' &&
      (component as AshbyCompensationComponent).compensationType === 'Salary' &&
      stringOr((component as AshbyCompensationComponent).interval, '')
        .trim()
        .toUpperCase() === '1 YEAR',
  );
  if (!salary) {
    return {};
  }
  const { min, max, period } = annualizeSalary(
    salary.minValue,
    salary.maxValue,
    'year',
    ANNUAL,
  );
  if (min === undefined && max === undefined) {
    return {};
  }
  const currency = stringOr(salary.currencyCode, '').trim().toUpperCase();
  return { min, max, period, currency: currency || undefined };
}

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
 * and its `location` text ({@link readAtsLocation}); a hybrid or on-site
 * one is in its address country. The salary is the yearly one
 * ({@link ashbySalary}). The terms name no attribution and say nothing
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
   * One job as a listing, or null for a job without an id, a title or a
   * job page URL.
   */
  private normalizeJob(job: AshbyJob, company: string): JobListing | null {
    const id = stringOr(job.id, '').trim();
    const title = stringOr(job.title, '').trim();
    const url = httpUrlOrEmpty(job.jobUrl);
    if (!id || !title || !url) {
      this.logger.debug(
        `Ashby job without an id, a title or a URL skipped: ${String(job.id)}`,
      );
      return null;
    }

    const locationText = stringOr(job.location, '').trim();
    const addressCountry = countryOfAddress(job.address);
    const reach =
      stringOr(job.workplaceType, '').toLowerCase() === 'remote'
        ? atsRemoteReach(
            readAtsLocation([
              addressCountry,
              ...(Array.isArray(job.secondaryLocations)
                ? (job.secondaryLocations as unknown[]).map((secondary) =>
                    countryOfAddress(
                      (secondary as { address?: unknown } | null)?.address,
                    ),
                  )
                : []),
              locationText,
            ]),
          )
        : undefined;
    const country = reach
      ? undefined
      : atsSingleCountry(readAtsLocation([addressCountry]));
    const salary = ashbySalary(job.compensation);

    return {
      id,
      title,
      company,
      description: capDescription(
        stringOr(job.descriptionPlain, '').trim() ||
          htmlToText(stringOr(job.descriptionHtml, '')) ||
          'No description available.',
      ),
      url,
      location:
        reach?.location ??
        (locationText || (country ? countryName(country) : '')),
      isRemote: reach !== undefined,
      remoteScope: reach?.remoteScope,
      locationRestrictions: reach?.locationRestrictions,
      country,
      employmentType: firstKnownLabel(job.employmentType, EMPLOYMENT_TYPES),
      salaryMin: salary.min,
      salaryMax: salary.max,
      salaryPeriod: salary.period,
      salaryCurrency: salary.currency,
      postedDate: isoDate(job.publishedAt),
      source: ASHBY_SOURCE,
    };
  }
}

/** The `postalAddress.addressCountry` text of an address; empty when none. */
function countryOfAddress(address: unknown): string {
  const postal = (address as { postalAddress?: unknown } | null | undefined)
    ?.postalAddress as { addressCountry?: unknown } | null | undefined;
  return stringOr(postal?.addressCountry, '').trim();
}

/** An ISO 8601 date-time as a Date; an invalid Date when missing. */
function isoDate(value: unknown): Date {
  return typeof value === 'string' && value.trim() !== ''
    ? new Date(value.trim())
    : new Date(Number.NaN);
}
