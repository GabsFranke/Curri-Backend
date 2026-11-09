import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  ProviderPageOptions,
  ProviderSearchFilter,
} from '../../interfaces/job-provider.interface';
import { JobListing, RemoteScope, SearchQuery } from '../../types/job.types';
import { countryCodeFromName } from '../countries/countries.util';
import { georgiaIsCountry, namesGeorgia } from '../countries/georgia.util';
import { regionCountryCodes } from '../countries/regions';
import { JobProviderError } from '../errors/job-errors';
import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  capDescription,
  numericJobId,
  remoteLocationText,
  stringArray,
  stringOr,
} from '../postings/listing-normalizers';
import { FeedCache } from './feed-cache';
import { FEED_PAGING, FeedJob, searchFeeds } from './feed-provider.util';
import { htmlToText } from './html-text.util';
import {
  ProviderHttpClient,
  hostOf,
  readNonNegativeInt,
} from './http/provider-http-client';
import { httpUrlOrEmpty } from './safe-url.util';

/**
 * One item of the `GET /api` array; every field is read defensively. The
 * first item is the legal notice (`last_updated`, `legal`), not a job.
 *
 * @see https://remoteok.com/api
 */
interface RemoteOkJob {
  id?: unknown;
  epoch?: unknown;
  date?: unknown;
  company?: unknown;
  position?: unknown;
  tags?: unknown;
  description?: unknown;
  location?: unknown;
  salary_min?: unknown;
  salary_max?: unknown;
  url?: unknown;
}

/** Who may apply to a RemoteOK job, read from its free-text `location`. */
export interface RemoteOkReach {
  remoteScope: RemoteScope;
  /** ISO codes, sorted; regions expanded to their countries. */
  locationRestrictions: string[];
  /** The listing's location line. */
  location: string;
}

/** Source id of every listing this provider returns. */
export const REMOTEOK_SOURCE = 'remoteok';

/** Name the RemoteOK terms require crediting next to its jobs. */
export const REMOTEOK_ATTRIBUTION_NAME = 'Remote OK';

/** Full descriptions are kept, capped at this many characters. */
export const REMOTEOK_MAX_DESCRIPTION_LENGTH = MAX_LISTING_DESCRIPTION_LENGTH;

/**
 * How long the feed stays fresh when `REMOTEOK_FEED_TTL_MS` is unset or
 * invalid: the default feed holds the 99 most recent jobs, a few new ones
 * an hour.
 */
export const DEFAULT_REMOTEOK_FEED_TTL_MS = 60 * 60 * 1000;

/**
 * Query-log freshness: matching runs on the cached feed, so it is cheap,
 * and the feed itself is read at most once per feed TTL.
 */
export const REMOTEOK_QUERY_LOG_TTL_MS = 60 * 60 * 1000;

const DEFAULT_BASE_URL = 'https://remoteok.com';
const FEED_PATH = '/api';

/** Cache key of the one feed (RemoteOK has a single default feed). */
const FEED_KEY = 'default';

/**
 * Default minimum gap between request starts. RemoteOK publishes no rate
 * limit and sends no rate-limit headers; the feed is read about once an
 * hour, so the gap only matters after failures. Override it with
 * `REMOTEOK_MIN_INTERVAL_MS` (0 disables spacing).
 */
const DEFAULT_MIN_INTERVAL_MS = 2000;

/** Host of the RemoteOK job pages (the feed writes it `remoteOK.com`). */
const REMOTEOK_HOST = 'remoteok.com';

/** `location` parts (any case) that open a job to everyone. */
const WORLDWIDE_WORDS = new Set(['worldwide', 'anywhere', 'global']);

/** Separators between the places of a `location`. */
const LOCATION_SEPARATORS = /[,/;|]/;

/**
 * The word "Remote" with its separator at the start or end of a location
 * part: "Remote - US", "Remote UK", "Mexico - Remote".
 */
const REMOTE_AFFIX = /^remote\b[\s:-]*|[\s:-]*\bremote$/gi;

/**
 * A UTF-8 character read as Latin-1: a lead byte (U+00C2 to U+00F4)
 * followed by a continuation byte (U+0080 to U+00BF), as in `MÃ©xico`.
 */
const MOJIBAKE = /[\u00c2-\u00f4][\u0080-\u00bf]/;

/** A character beyond Latin-1, which a Latin-1 string cannot hold. */
const BEYOND_LATIN1 = /[\u0100-\uffff]/;

/**
 * `text` with RemoteOK's mojibake undone: UTF-8 that was read as Latin-1
 * ("Ciudad de MÃ©xico" is "Ciudad de México"). Only a string that shows
 * the pattern and is all Latin-1 is re-decoded, and the result is kept
 * only when it decodes cleanly (no U+FFFD); anything else is returned as
 * is.
 */
export function fixMojibake(text: string): string {
  if (!MOJIBAKE.test(text) || BEYOND_LATIN1.test(text)) {
    return text;
  }
  const decoded = Buffer.from(text, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? text : decoded;
}

/**
 * Who may apply to a RemoteOK job, from its free-text `location` (empty on
 * about 40% of jobs, often an office city):
 *
 * - empty: `unknown`;
 * - a part that is Worldwide, Anywhere or Global: `worldwide`;
 * - country and region names (parts split on `,`, `/`, `;`, `|`, with a
 *   leading or trailing "Remote" dropped): `restricted` to their codes
 *   ("Remote - US", "Ciudad de México, Mexico", "LATAM"). A two-letter
 *   part counts as a country code only when it is the whole location:
 *   after a city it is a state or province ("Columbus, IN" is Indiana, not
 *   India). "Georgia" is the country only as {@link georgiaIsCountry}
 *   reads it ("Tbilisi, Georgia"), not the US state ("Atlanta, Georgia,
 *   USA") nor after a city ("Atlanta, Georgia");
 * - anything else ("Remote", "Boston"): `unknown`.
 *
 * The location line is that of {@link remoteLocationText}, with the
 * words RemoteOK wrote when it named a region ("Remote: LATAM").
 */
export function remoteOkReach(location: unknown): RemoteOkReach {
  const text = typeof location === 'string' ? location : '';
  const parts = text
    .split(LOCATION_SEPARATORS)
    .map((part) => part.replace(REMOTE_AFFIX, '').trim())
    .filter((part) => part !== '');
  if (parts.some((part) => WORLDWIDE_WORDS.has(part.toLowerCase()))) {
    return {
      remoteScope: 'worldwide',
      locationRestrictions: [],
      location: remoteLocationText('worldwide', []),
    };
  }

  const codes = new Set<string>();
  const named: string[] = [];
  let regionListed = false;
  for (const [index, part] of parts.entries()) {
    const region = regionCountryCodes(part);
    if (region) {
      regionListed = true;
      region.forEach((code) => codes.add(code));
      named.push(part);
      continue;
    }
    const code =
      part.length > 2 || parts.length === 1 ? countryCodeFromName(part) : null;
    if (
      code &&
      !(namesGeorgia(part) && !georgiaIsCountry(text, parts[index - 1]))
    ) {
      codes.add(code);
      named.push(part);
    }
  }

  const restrictions = [...codes].sort();
  if (restrictions.length === 0) {
    return {
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: remoteLocationText('unknown', []),
    };
  }
  return {
    remoteScope: 'restricted',
    locationRestrictions: restrictions,
    location: remoteLocationText(
      'restricted',
      restrictions,
      regionListed ? named : [],
    ),
  };
}

/**
 * A job's posting date: `date` (ISO 8601 with an offset), else `epoch`
 * (Unix seconds); an invalid Date (stored as no date) when neither reads.
 */
export function remoteOkPostedDate(date: unknown, epoch: unknown): Date {
  if (typeof date === 'string' && date.trim() !== '') {
    const parsed = new Date(date.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return typeof epoch === 'number' && Number.isFinite(epoch) && epoch > 0
    ? new Date(epoch * 1000)
    : new Date(Number.NaN);
}

/**
 * RemoteOK remote job board provider (free public API, no key).
 *
 * RemoteOK has no search: `GET /api` returns its default feed, the 99 most
 * recent jobs (parameters other than `tag` are ignored, and `tag` matches
 * one tag at a time). The feed is read whole into a {@link FeedCache}
 * shared by every search, at most once per feed TTL, and searched on our
 * side ({@link searchFeeds}): a job matches when its title or its `tags`
 * hold every word of the query, and with `filters.country` it must be
 * open to that country. The answer is one page ({@link FEED_PAGING}).
 * Every job is remote, so
 * `filters.remote` is not a supported search filter. `getJob` always
 * returns null: the public detail page reads the stored posting.
 *
 * Who may apply comes from the free-text `location` ({@link remoteOkReach}).
 * Text fields are often UTF-8 read as Latin-1, which
 * {@link fixMojibake} undoes. The terms ask for a followed link back to the
 * job's RemoteOK page and for Remote OK to be named as the source:
 * listings link to the RemoteOK page (`url`), with {@link attributionName}
 * set (the credited link stays followable). Its FAQ welcomes job
 * aggregators that credit it, and nothing forbids indexing (checked
 * 2026-11-08, `job-apis/`), hence `syndicationAllowed: true`.
 *
 * Failures are thrown as {@link JobProviderError}; the search service turns
 * them into `degraded` results. A failed feed load is remembered by the
 * cache for a while, so the feed is not hammered.
 *
 * @remarks
 * Environment variables (all optional):
 * - `REMOTEOK_FEED_TTL_MS`: how long the feed stays fresh
 *   (default {@link DEFAULT_REMOTEOK_FEED_TTL_MS})
 * - `REMOTEOK_MIN_INTERVAL_MS`: minimum gap between request starts
 *   (default {@link DEFAULT_MIN_INTERVAL_MS}; 0 disables spacing)
 */
@Injectable()
export class RemoteOkProvider implements JobProvider {
  readonly source = REMOTEOK_SOURCE;
  readonly attributionName = REMOTEOK_ATTRIBUTION_NAME;
  readonly syndicationAllowed = true;
  readonly supportedSearchFilters: readonly ProviderSearchFilter[] = [
    'country',
  ];
  readonly queryLogTtlMs = REMOTEOK_QUERY_LOG_TTL_MS;
  readonly paging = FEED_PAGING;

  private readonly logger = new LoggerService(RemoteOkProvider.name);
  private readonly http: ProviderHttpClient;
  private readonly feeds: FeedCache<readonly FeedJob[]>;

  constructor() {
    const ttl = readNonNegativeInt(
      process.env.REMOTEOK_FEED_TTL_MS,
      DEFAULT_REMOTEOK_FEED_TTL_MS,
    );
    this.feeds = new FeedCache({
      ttlMs: ttl > 0 ? ttl : DEFAULT_REMOTEOK_FEED_TTL_MS,
    });
    this.http = new ProviderHttpClient({
      source: REMOTEOK_SOURCE,
      label: 'RemoteOK API',
      baseURL: DEFAULT_BASE_URL,
      logger: this.logger,
      minIntervalMs: readNonNegativeInt(
        process.env.REMOTEOK_MIN_INTERVAL_MS,
        DEFAULT_MIN_INTERVAL_MS,
      ),
    });
  }

  /**
   * Search the cached RemoteOK feed.
   *
   * @param query - Query text, matched against titles and tags;
   *   `filters.country` (ISO code) keeps the jobs open to that country,
   *   worldwide and unknown ones included
   * @param options - Abort signal and deadline: how long to wait for the
   *   feed (a load not done by then goes on for the next search); an
   *   expired feed is answered stale at once while it reloads
   * @returns Matching listings, newest first: always the whole answer
   *   (the one page of {@link searchPage} is never `incomplete`)
   * @throws JobProviderError `http` when the feed failed to load, now or
   *   recently (a feed of unexpected shape, or with no job item, included);
   *   `timeout` when it was not loaded by the deadline (it keeps loading
   *   for the next search)
   */
  async search(
    query: SearchQuery,
    options: ProviderCallOptions = {},
  ): Promise<JobListing[]> {
    return (await this.searchPage(query, { ...options, page: 1 })).listings;
  }

  /**
   * {@link search} as its one page ({@link FEED_PAGING}); a later page is
   * empty. With one feed, the page is never `incomplete`: the search fails
   * instead when the feed is not read.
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
      source: REMOTEOK_SOURCE,
      label: 'RemoteOK',
      keys: [FEED_KEY],
      cache: this.feeds,
      load: () => this.loadFeed(),
      query,
      options: callOptions,
      logger: this.logger,
    });
  }

  /** RemoteOK has no single-job endpoint: always null. */
  getJob(): Promise<JobListing | null> {
    return Promise.resolve(null);
  }

  /**
   * The feed's jobs, skipping the legal notice and jobs without an id, a
   * title or a RemoteOK job page URL. Runs on its own (no caller's signal):
   * the HTTP client's timeouts bound it.
   *
   * @throws JobProviderError when the request fails, or
   *   (`invalid_response`) when the body is not an array, has no job item
   *   (only the legal notice), or none of its jobs can be read
   */
  private async loadFeed(): Promise<readonly FeedJob[]> {
    const items = await this.http.get<unknown>(FEED_PATH, {});
    if (!Array.isArray(items)) {
      this.logger.warn('RemoteOK API returned unexpected response structure');
      throw new JobProviderError(
        REMOTEOK_SOURCE,
        'invalid_response',
        'RemoteOK API returned unexpected response structure',
      );
    }

    const jobs: FeedJob[] = [];
    let skipped = 0;
    for (const item of items as unknown[]) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const raw = item as RemoteOkJob;
      if (raw.id === undefined && raw.position === undefined) {
        continue;
      }
      const job = this.normalizeJob(raw);
      if (job) {
        jobs.push(job);
      } else {
        skipped += 1;
      }
    }
    if (jobs.length === 0) {
      // No job item at all (only the legal notice), or none readable: a
      // changed feed, not an empty board.
      throw new JobProviderError(
        REMOTEOK_SOURCE,
        'invalid_response',
        skipped > 0
          ? `RemoteOK feed: none of its ${skipped} jobs could be read`
          : 'RemoteOK feed has no job items',
      );
    }
    this.logger.debug(
      `RemoteOK feed loaded: ${jobs.length} jobs, ${skipped} skipped`,
    );
    return jobs;
  }

  /**
   * One job as a listing with its tags, or null for a job without an id,
   * a title, or a URL on remoteok.com (the terms require linking to the
   * RemoteOK job page).
   */
  private normalizeJob(job: RemoteOkJob): FeedJob | null {
    const id = numericJobId(job.id);
    const title = fixMojibake(stringOr(job.position, '')).trim();
    const url = httpUrlOrEmpty(job.url);
    const host = url ? hostOf(url) : undefined;
    if (
      !id ||
      !title ||
      !host ||
      (host !== REMOTEOK_HOST && !host.endsWith(`.${REMOTEOK_HOST}`))
    ) {
      this.logger.debug(
        `RemoteOK job without an id, a title or a RemoteOK job page URL skipped: ${String(job.id)}`,
      );
      return null;
    }

    const reach = remoteOkReach(fixMojibake(stringOr(job.location, '')));
    const salaryMin = positiveAmount(job.salary_min);
    const salaryMax = positiveAmount(job.salary_max);
    const listing: JobListing = {
      id,
      title,
      company:
        fixMojibake(stringOr(job.company, '')).trim() || 'Unknown Company',
      description: capDescription(
        htmlToText(fixMojibake(stringOr(job.description, ''))) ||
          'No description available.',
      ),
      url,
      location: reach.location,
      isRemote: true,
      salaryMin,
      salaryMax,
      postedDate: remoteOkPostedDate(job.date, job.epoch),
      locationRestrictions: reach.locationRestrictions,
      remoteScope: reach.remoteScope,
      source: REMOTEOK_SOURCE,
    };
    if (salaryMin !== undefined || salaryMax !== undefined) {
      listing.salaryPeriod = 'year';
    }
    return { listing, tags: stringArray(job.tags).map(fixMojibake) };
  }
}

/**
 * A salary amount above 0, rounded; undefined otherwise (RemoteOK writes 0
 * for none). Read as a year's pay; RemoteOK gives no currency.
 */
function positiveAmount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}
