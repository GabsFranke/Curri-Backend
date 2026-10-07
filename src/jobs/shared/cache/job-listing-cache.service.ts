import { Inject, Injectable, Optional } from '@nestjs/common';
import { JobListing, SearchQuery } from '../../types/job.types';

/** Provider search results are reused for 15 minutes per (provider, query). */
export const SEARCH_CACHE_TTL_MS = 15 * 60 * 1000;
export const SEARCH_CACHE_MAX_ENTRIES = 500;

/** Listings stay resolvable by (source, id) for 60 minutes after last seen. */
export const LISTING_CACHE_TTL_MS = 60 * 60 * 1000;
export const LISTING_CACHE_MAX_ENTRIES = 5000;

/** Optional injection token for the clock (milliseconds since epoch). */
export const JOB_LISTING_CACHE_CLOCK = 'JOB_LISTING_CACHE_CLOCK';

export type CacheClock = () => number;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Size-bounded map whose entries expire after a fixed TTL.
 *
 * Insertion order doubles as age order: writing a key moves it to the end,
 * and when the map is over capacity the oldest entries are evicted first.
 */
class ExpiringMap<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
    private readonly now: CacheClock,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });

    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) {
        break;
      }
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * In-memory caches for job search (assumption A7).
 *
 * - **Search cache**: raw results of one provider for one query, so
 *   pagination, refreshes of the same page and repeated public searches do
 *   not re-run the metered provider fan-out.
 * - **Listing index**: listings by `(source, id)`, including every
 *   `(source, id)` pair a merged listing carries in `sourceIds`, so match,
 *   save and tailor requests can resolve job refs without a provider call.
 *
 * Both are per process (risk R14): a cold instance falls back to
 * `provider.getJob`.
 */
@Injectable()
export class JobListingCacheService {
  private readonly searchResults: ExpiringMap<JobListing[]>;
  private readonly listings: ExpiringMap<JobListing>;

  constructor(
    @Optional()
    @Inject(JOB_LISTING_CACHE_CLOCK)
    now: CacheClock = () => Date.now(),
  ) {
    this.searchResults = new ExpiringMap(
      SEARCH_CACHE_TTL_MS,
      SEARCH_CACHE_MAX_ENTRIES,
      now,
    );
    this.listings = new ExpiringMap(
      LISTING_CACHE_TTL_MS,
      LISTING_CACHE_MAX_ENTRIES,
      now,
    );
  }

  /**
   * Search cache key: provider source plus the normalized query text
   * (lowercased, whitespace collapsed) and the provider-side filters and
   * config that change what the provider returns.
   */
  static searchKey(source: string, query: SearchQuery): string {
    return `${normalizeSource(source)}|${JSON.stringify([
      query.query.replace(/\s+/g, ' ').trim().toLowerCase(),
      query.filters ?? null,
      query.providerConfig ?? null,
    ])}`;
  }

  /** Cached provider results for this query, or `undefined` on a miss. */
  getSearchResults(
    source: string,
    query: SearchQuery,
  ): JobListing[] | undefined {
    const cached = this.searchResults.get(
      JobListingCacheService.searchKey(source, query),
    );
    return cached ? [...cached] : undefined;
  }

  /** Stores one provider's successful results for this query. */
  setSearchResults(
    source: string,
    query: SearchQuery,
    listings: JobListing[],
  ): void {
    this.searchResults.set(JobListingCacheService.searchKey(source, query), [
      ...listings,
    ]);
  }

  /** A listing seen recently under this `(source, id)`, if any. */
  getListing(source: string, id: string): JobListing | undefined {
    return this.listings.get(listingKey(source, id));
  }

  /**
   * Indexes listings under their own `(source, id)` and under every pair in
   * `sourceIds`, refreshing the TTL of each key.
   */
  putListings(listings: JobListing[]): void {
    for (const listing of listings) {
      if (!listing) {
        continue;
      }
      const keys = new Set<string>();
      if (listing.source && listing.id) {
        keys.add(listingKey(listing.source, listing.id));
      }
      for (const [source, id] of Object.entries(listing.sourceIds ?? {})) {
        if (source && typeof id === 'string' && id) {
          keys.add(listingKey(source, id));
        }
      }
      for (const key of keys) {
        this.listings.set(key, listing);
      }
    }
  }

  /** Drops every cached search result and listing. */
  clear(): void {
    this.searchResults.clear();
    this.listings.clear();
  }
}

function normalizeSource(source: string): string {
  return source.trim().toLowerCase();
}

function listingKey(source: string, id: string): string {
  return `${normalizeSource(source)}:${id}`;
}
