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
import { countryName } from '../../countries/countries.util';
import { JobProviderError } from '../../errors/job-errors';
import {
  capDescription,
  numericJobId,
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
  AtsLocation,
  atsRemoteReach,
  atsSingleCountry,
  readAtsLocation,
} from './ats-location.util';

/**
 * Top level of `GET /v1/boards/{token}/jobs`.
 *
 * @see https://developers.greenhouse.io/job-board.html
 */
interface GreenhouseBoardResponse {
  jobs?: unknown;
}

/** One job of a board; every field is read defensively. */
interface GreenhouseJob {
  id?: unknown;
  title?: unknown;
  absolute_url?: unknown;
  company_name?: unknown;
  location?: unknown;
  offices?: unknown;
  content?: unknown;
  first_published?: unknown;
  updated_at?: unknown;
}

/** Source id of every listing this provider returns. */
export const GREENHOUSE_SOURCE = 'greenhouse';

/**
 * How long a board stays fresh when `GREENHOUSE_FEED_TTL_MS` is unset or
 * invalid: company boards change a few times a day at most.
 */
export const DEFAULT_GREENHOUSE_FEED_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Query-log freshness: matching runs on the cached boards, so a search
 * costs no request and can be repeated often.
 */
export const GREENHOUSE_QUERY_LOG_TTL_MS = 60 * 60 * 1000;

const BASE_URL = 'https://boards-api.greenhouse.io';

/**
 * Default minimum gap between request starts. Greenhouse publishes no rate
 * limit for the job board API (about 106 requests 2.2 s apart were not
 * throttled); override with `GREENHOUSE_MIN_INTERVAL_MS` (0 disables
 * spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 500;

/** The entities of entity-escaped HTML, by name. */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * Plain text of a Greenhouse job's `content`: HTML whose markup is itself
 * entity-escaped (`&lt;p&gt;Fish &amp;amp; chips&lt;/p&gt;`). The
 * escaping is undone once (`&lt;`, `&gt;`, `&quot;`, `&apos;`, `&amp;` and
 * numeric entities), then the HTML is read with {@link htmlToText}, which
 * decodes the entities of the text itself ("Fish & chips").
 */
export function greenhouseContentText(content: unknown): string {
  if (typeof content !== 'string') {
    return '';
  }
  const html = content.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (entity, decimal?: string, hex?: string, name?: string) => {
      const code = decimal
        ? Number(decimal)
        : hex
          ? Number.parseInt(hex, 16)
          : undefined;
      if (code !== undefined) {
        return code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : entity;
      }
      return NAMED_ENTITIES[(name ?? '').toLowerCase()] ?? entity;
    },
  );
  return htmlToText(html);
}

/**
 * Greenhouse job board provider (free public API, no key): the boards of
 * the companies in `ATS_COMPANIES.greenhouse`.
 *
 * Greenhouse has no search across companies, so each board is read whole,
 * descriptions included (`GET /v1/boards/{token}/jobs?content=true`), into
 * a {@link FeedCache} that keeps it {@link DEFAULT_GREENHOUSE_FEED_TTL_MS}
 * long, and searched on our side ({@link searchFeeds}): a job matches when
 * its title has every word of the query. A board that answers 404 is
 * skipped (and logged) for a day. `getJob` always returns null: the public
 * detail page reads the stored posting.
 *
 * Greenhouse has no remote flag: who may apply is read from the free-text
 * `location.name` ("Remote, Canada; Remote, United States", "Home based -
 * EMEA"), and from the `offices` names when the location names no place
 * ({@link readAtsLocation}). A job without a remote word is on-site, in
 * the one country its location names (none when it names several). The
 * date is `first_published` (`updated_at` changes with bulk edits), so a
 * long-open job keeps its age. The terms name no attribution and say
 * nothing about syndication, hence `syndicationAllowed: false`.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results.
 *
 * @remarks
 * Environment variables (all optional):
 * - `GREENHOUSE_FEED_TTL_MS`: how long a board stays fresh
 *   (default {@link DEFAULT_GREENHOUSE_FEED_TTL_MS})
 * - `GREENHOUSE_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class GreenhouseProvider implements JobProvider {
  readonly source = GREENHOUSE_SOURCE;
  readonly syndicationAllowed = false;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
    'remote',
  ];
  readonly queryLogTtlMs = GREENHOUSE_QUERY_LOG_TTL_MS;
  readonly paging = FEED_PAGING;

  private readonly logger = new LoggerService(GreenhouseProvider.name);
  private readonly http: ProviderHttpClient;
  private readonly companies: readonly AtsCompany[] = ATS_COMPANIES.greenhouse;
  private readonly feeds: FeedCache<readonly FeedJob[]>;

  constructor() {
    const ttl = readNonNegativeInt(
      process.env.GREENHOUSE_FEED_TTL_MS,
      DEFAULT_GREENHOUSE_FEED_TTL_MS,
    );
    this.feeds = new FeedCache({
      ttlMs: ttl > 0 ? ttl : DEFAULT_GREENHOUSE_FEED_TTL_MS,
    });
    this.http = new ProviderHttpClient({
      source: GREENHOUSE_SOURCE,
      label: 'Greenhouse API',
      baseURL: BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.GREENHOUSE_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
      // An unknown board: logged once by the feed search.
      expectedStatuses: [404],
    });
    if (atsSlugs(this.companies).length === 0) {
      this.logger.warn(
        'Greenhouse: ATS_COMPANIES.greenhouse lists no company; its searches find nothing',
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
      source: GREENHOUSE_SOURCE,
      label: 'Greenhouse',
      keys: atsSlugs(this.companies),
      cache: this.feeds,
      load: (token) => this.loadBoard(token),
      query,
      options: callOptions,
      logger: this.logger,
    });
  }

  /** Greenhouse boards are read whole: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The jobs of one board as feed jobs, skipping jobs without an id, a
   * title or a job page URL.
   *
   * @throws FeedMissingError when the board answers 404
   * @throws JobProviderError when the request fails, or (`invalid_response`)
   *   when `jobs` is not an array or none of its jobs can be read
   */
  private async loadBoard(token: string): Promise<readonly FeedJob[]> {
    let response: GreenhouseBoardResponse;
    try {
      response = await this.http.get<GreenhouseBoardResponse>(
        `/v1/boards/${encodeURIComponent(token)}/jobs`,
        { content: 'true' },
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
        GREENHOUSE_SOURCE,
        'invalid_response',
        `Greenhouse board "${token}" returned unexpected response structure`,
      );
    }
    const company = atsCompanyName(this.companies, token);
    const feed: FeedJob[] = [];
    for (const job of jobs as unknown[]) {
      const listing =
        job && typeof job === 'object'
          ? this.normalizeJob(job as GreenhouseJob, company)
          : null;
      if (listing) {
        feed.push({ listing });
      }
    }
    if (jobs.length > 0 && feed.length === 0) {
      // A changed job shape, not an empty board.
      throw new JobProviderError(
        GREENHOUSE_SOURCE,
        'invalid_response',
        `Greenhouse board "${token}": none of its ${jobs.length} jobs could be read`,
      );
    }
    return feed;
  }

  /**
   * One job as a listing, or null for a job without an id, a title or a
   * job page URL.
   */
  private normalizeJob(
    job: GreenhouseJob,
    companyName: string,
  ): JobListing | null {
    const id = numericJobId(job.id);
    const title = stringOr(job.title, '').trim();
    const url = httpUrlOrEmpty(job.absolute_url);
    if (!id || !title || !url) {
      this.logger.debug(
        `Greenhouse job without an id, a title or a URL skipped: ${String(job.id)}`,
      );
      return null;
    }

    const locationName = stringOr(
      (job.location as { name?: unknown } | null)?.name,
      '',
    ).trim();
    const officeNames = Array.isArray(job.offices)
      ? (job.offices as unknown[])
          .map((office) =>
            stringOr((office as { name?: unknown } | null)?.name, '').trim(),
          )
          .filter((name) => name !== '')
      : [];
    const location = jobLocation(locationName, officeNames);
    const reach = location.remote ? atsRemoteReach(location) : undefined;
    const country = reach ? undefined : atsSingleCountry(location);

    return {
      id,
      title,
      company: stringOr(job.company_name, '').trim() || companyName,
      description: capDescription(
        greenhouseContentText(job.content) || 'No description available.',
      ),
      url,
      location:
        reach?.location ??
        (locationName ||
          officeNames.join('; ') ||
          (country ? countryName(country) : '')),
      isRemote: reach !== undefined,
      remoteScope: reach?.remoteScope,
      locationRestrictions: reach?.locationRestrictions,
      country,
      postedDate: isoDate(job.first_published ?? job.updated_at),
      source: GREENHOUSE_SOURCE,
    };
  }
}

/**
 * What a job's `location.name` says, or, when it names neither a place nor
 * the whole world, what it and the `offices` names say together.
 */
function jobLocation(
  locationName: string,
  officeNames: readonly string[],
): AtsLocation {
  const location = readAtsLocation([locationName]);
  return location.codes.length > 0 || location.worldwide
    ? location
    : readAtsLocation([locationName, ...officeNames]);
}

/** An ISO 8601 date-time as a Date; an invalid Date when missing. */
function isoDate(value: unknown): Date {
  return typeof value === 'string' && value.trim() !== ''
    ? new Date(value.trim())
    : new Date(Number.NaN);
}
