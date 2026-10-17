import { LoggerService } from '../../../logger/logger.service';
import {
  ProviderCallOptions,
  ProviderPage,
  ProviderPaging,
} from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import { isOpenToCountry } from '../countries/eligibility.util';
import { JobProviderError } from '../errors/job-errors';
import { FeedCache, FeedMissingError } from './feed-cache';
import { matchesSearch } from './feed-search.util';

/** Most listings one {@link searchFeeds} returns by default. */
export const DEFAULT_FEED_MAX_MATCHES = 60;

/**
 * Paging of a provider searched with {@link searchFeeds}: its whole answer
 * is one page, so the page can say when it is incomplete
 * (`ProviderPage.incomplete`).
 */
export const FEED_PAGING: ProviderPaging = {
  pageSize: DEFAULT_FEED_MAX_MATCHES,
  maxPages: 1,
};

/** One job of a whole feed: its listing, and the tags it is matched on too. */
export interface FeedJob {
  listing: JobListing;
  /** The source's own tags ("react", "front-end"), matched like title words. */
  tags?: readonly string[];
}

/** Arguments of {@link searchFeeds}. */
export interface SearchFeedsArgs {
  /** Provider source id, carried by the error when every feed failed. */
  source: string;
  /** Name in log lines ("RemoteOK", "Greenhouse"). */
  label: string;
  /** The feeds to search: one key for a whole board, or one per company. */
  keys: readonly string[];
  /** The provider's feed cache, shared by all its searches. */
  cache: FeedCache<readonly FeedJob[]>;
  /**
   * Loads the feed of one key (through the cache: one load at a time per
   * key). Throws {@link FeedMissingError} when the feed does not exist.
   */
  load: (key: string) => Promise<readonly FeedJob[]>;
  /** The search: its text, and the `country` and `remote` filters. */
  query: SearchQuery;
  /** The caller's signal and deadline: how long to wait for the feeds. */
  options?: ProviderCallOptions;
  /** The provider's logger (log lines keep its context). */
  logger: LoggerService;
  /** Most listings returned (default {@link DEFAULT_FEED_MAX_MATCHES}). */
  maxMatches?: number;
}

/**
 * Our search over whole feeds, for sources without a search of their own:
 *
 * 1. waits for the feed of every key through `cache`, up to the caller's
 *    deadline (see {@link FeedCache.get}); a feed not ready by then is
 *    skipped this time and keeps loading for the next search;
 * 2. keeps the jobs whose title or tags match the query
 *    ({@link matchesSearch});
 * 3. with `filters.remote === true`, keeps remote jobs only;
 * 4. with `filters.country`, keeps remote jobs open to that country
 *    ({@link isOpenToCountry}) and on-site or hybrid jobs in it;
 * 5. sorts newest first (undated last) and keeps the first `maxMatches`.
 *
 * Every failed load is logged once at warn (the cache remembers it, so it
 * is not loaded again for a while); a missing feed says so. How many
 * feeds were skipped or failed is logged at debug.
 *
 * With no feed ready by the deadline (every one still loading, or still
 * loading and failed) there is no answer: it fails as `timeout`, so an
 * empty result is never taken (and query-logged) as "nothing matched".
 * An answer that left out a feed still loading or failed is `incomplete`
 * (its listings are kept, but not query-logged); a missing feed (an
 * unknown company, {@link FeedMissingError}) does not make it so, as it
 * stays missing.
 *
 * @returns one page ({@link FEED_PAGING}) of copies of the matching
 *   listings, with no more after it
 * @throws JobProviderError `http` when every feed failed and none was read;
 *   `timeout` when no feed was read and some are still loading
 */
export async function searchFeeds({
  source,
  label,
  keys,
  cache,
  load,
  query,
  options = {},
  logger,
  maxMatches = DEFAULT_FEED_MAX_MATCHES,
}: SearchFeedsArgs): Promise<ProviderPage> {
  const loadLogged = async (key: string): Promise<readonly FeedJob[]> => {
    try {
      return await load(key);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      logger.warn(
        error instanceof FeedMissingError
          ? `${label}: feed "${key}" not found (${reason}); skipped until ${new Date(Date.now() + cache.missingTtlMs).toISOString()}`
          : `${label}: feed "${key}" failed to load (${reason}); next try after ${new Date(Date.now() + cache.failureTtlMs).toISOString()}`,
      );
      throw error;
    }
  };

  const { signal, deadline } = options;
  const outcomes = await Promise.allSettled(
    keys.map((key) =>
      cache.get(key, () => loadLogged(key), { signal, deadline }),
    ),
  );

  const feeds: (readonly FeedJob[])[] = [];
  let skipped = 0;
  let firstFailure: unknown;
  let failed = 0;
  let missing = 0;
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      failed += 1;
      firstFailure ??= outcome.reason;
      if (outcome.reason instanceof FeedMissingError) {
        missing += 1;
      }
    } else if (outcome.value === undefined) {
      skipped += 1;
    } else {
      feeds.push(outcome.value);
    }
  }
  if (skipped + failed > 0) {
    logger.debug(
      `${label} "${query.query}": ${skipped} of ${keys.length} feeds not loaded yet, ${failed} failed`,
    );
  }
  if (keys.length > 0 && failed === keys.length) {
    throw new JobProviderError(
      source,
      'http',
      `${label}: every feed failed to load (${failed})`,
      { cause: firstFailure },
    );
  }
  if (feeds.length === 0 && skipped > 0) {
    throw new JobProviderError(
      source,
      'timeout',
      `${label}: no feed loaded in time (${skipped} still loading, ${failed} failed)`,
    );
  }

  const remoteOnly = query.filters?.remote === true;
  const country = query.filters?.country?.toUpperCase();
  const matches = feeds
    .flat()
    .filter(
      ({ listing, tags }) =>
        matchesSearch(query.query, listing.title, tags) &&
        (!remoteOnly || listing.isRemote === true) &&
        (country === undefined ||
          (listing.isRemote === true
            ? isOpenToCountry(listing, country)
            : listing.country?.toUpperCase() === country)),
    )
    .map(({ listing }) => listing);

  const listings = matches
    .sort(newestFirst)
    .slice(0, maxMatches)
    .map((listing) => ({ ...listing }));
  return skipped + failed - missing > 0
    ? { listings, hasMore: false, incomplete: true }
    : { listings, hasMore: false };
}

/** Newest `postedDate` first; undated or invalid dates last. */
function newestFirst(a: JobListing, b: JobListing): number {
  const first = postedTime(a);
  const second = postedTime(b);
  return first === second ? 0 : first < second ? 1 : -1;
}

/** `postedDate` as epoch ms; minus infinity when missing or invalid. */
function postedTime(listing: JobListing): number {
  const time = new Date(listing.postedDate).getTime();
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}
