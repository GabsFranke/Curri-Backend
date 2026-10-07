import {
  JobListingCacheService,
  LISTING_CACHE_MAX_ENTRIES,
  LISTING_CACHE_TTL_MS,
  SEARCH_CACHE_MAX_ENTRIES,
  SEARCH_CACHE_TTL_MS,
} from './job-listing-cache.service';
import { JobListing, SearchQuery } from '../../types/job.types';

function listing(overrides: Partial<JobListing> = {}): JobListing {
  return {
    id: 'job-1',
    title: 'Software Engineer',
    company: 'ACME Corp',
    description: 'Build things',
    url: 'https://example.com/jobs/1',
    location: 'Berlin, Germany',
    postedDate: new Date('2026-01-01T00:00:00Z'),
    source: 'jsearch',
    ...overrides,
  };
}

describe('JobListingCacheService', () => {
  let now: number;
  let cache: JobListingCacheService;

  beforeEach(() => {
    now = 1_000_000;
    cache = new JobListingCacheService(() => now);
  });

  describe('search cache', () => {
    const query: SearchQuery = { query: 'React Developer' };

    it('returns stored results for the same provider and query', () => {
      const results = [listing()];
      cache.setSearchResults('jsearch', query, results);

      expect(cache.getSearchResults('jsearch', query)).toEqual(results);
    });

    it('normalizes the query text and source case', () => {
      cache.setSearchResults('jsearch', query, [listing()]);

      expect(
        cache.getSearchResults('JSearch', { query: '  react developer ' }),
      ).toHaveLength(1);
    });

    it('collapses inner whitespace in the query text', () => {
      cache.setSearchResults('jsearch', query, [listing()]);

      expect(
        cache.getSearchResults('jsearch', { query: 'react \n  developer' }),
      ).toHaveLength(1);
    });

    it('keeps providers, filters and provider config apart', () => {
      cache.setSearchResults('jsearch', query, [listing()]);

      expect(cache.getSearchResults('fixture', query)).toBeUndefined();
      expect(
        cache.getSearchResults('jsearch', {
          ...query,
          filters: { remote: true },
        }),
      ).toBeUndefined();
      expect(
        cache.getSearchResults('jsearch', {
          ...query,
          providerConfig: { page: 2 },
        }),
      ).toBeUndefined();
    });

    it('builds the documented key shape', () => {
      expect(
        JobListingCacheService.searchKey('JSearch', {
          query: ' React ',
          filters: { remote: true },
        }),
      ).toBe('jsearch|["react",{"remote":true},null]');
    });

    it('expires results after 15 minutes', () => {
      cache.setSearchResults('jsearch', query, [listing()]);

      now += SEARCH_CACHE_TTL_MS - 1;
      expect(cache.getSearchResults('jsearch', query)).toHaveLength(1);

      now += 1;
      expect(cache.getSearchResults('jsearch', query)).toBeUndefined();
    });

    it('caches an empty result as a hit', () => {
      cache.setSearchResults('jsearch', query, []);

      expect(cache.getSearchResults('jsearch', query)).toEqual([]);
    });

    it('returns copies so callers cannot change the cached array', () => {
      cache.setSearchResults('jsearch', query, [listing()]);

      cache.getSearchResults('jsearch', query)!.push(listing({ id: 'x' }));

      expect(cache.getSearchResults('jsearch', query)).toHaveLength(1);
    });

    it('evicts the oldest entry once over capacity', () => {
      for (let i = 0; i <= SEARCH_CACHE_MAX_ENTRIES; i++) {
        cache.setSearchResults('jsearch', { query: `q${i}` }, [listing()]);
      }

      expect(
        cache.getSearchResults('jsearch', { query: 'q0' }),
      ).toBeUndefined();
      expect(cache.getSearchResults('jsearch', { query: 'q1' })).toHaveLength(
        1,
      );
      expect(
        cache.getSearchResults('jsearch', {
          query: `q${SEARCH_CACHE_MAX_ENTRIES}`,
        }),
      ).toHaveLength(1);
    });

    it('treats a rewritten key as newest when evicting', () => {
      for (let i = 0; i < SEARCH_CACHE_MAX_ENTRIES; i++) {
        cache.setSearchResults('jsearch', { query: `q${i}` }, [listing()]);
      }
      cache.setSearchResults('jsearch', { query: 'q0' }, [listing()]);
      cache.setSearchResults('jsearch', { query: 'overflow' }, [listing()]);

      expect(cache.getSearchResults('jsearch', { query: 'q0' })).toHaveLength(
        1,
      );
      expect(
        cache.getSearchResults('jsearch', { query: 'q1' }),
      ).toBeUndefined();
    });
  });

  describe('listing index', () => {
    it('resolves a listing by its own source and id', () => {
      const job = listing({ id: 'abc', source: 'jsearch' });
      cache.putListings([job]);

      expect(cache.getListing('jsearch', 'abc')).toBe(job);
      expect(cache.getListing('JSEARCH', 'abc')).toBe(job);
      expect(cache.getListing('jsearch', 'ABC')).toBeUndefined();
    });

    it('indexes a merged listing under every sourceIds pair', () => {
      const merged = listing({
        id: 'a-1',
        source: 'jsearch',
        sourceTags: ['jsearch', 'fixture'],
        sourceIds: { jsearch: 'a-1', fixture: 'fx-07' },
      });
      cache.putListings([merged]);

      expect(cache.getListing('jsearch', 'a-1')).toBe(merged);
      expect(cache.getListing('fixture', 'fx-07')).toBe(merged);
      expect(cache.getListing('fixture', 'a-1')).toBeUndefined();
    });

    it('expires listings after 60 minutes and refreshes on re-put', () => {
      const job = listing();
      cache.putListings([job]);

      now += LISTING_CACHE_TTL_MS - 1;
      cache.putListings([job]);
      now += LISTING_CACHE_TTL_MS - 1;
      expect(cache.getListing('jsearch', 'job-1')).toBe(job);

      now += 1;
      expect(cache.getListing('jsearch', 'job-1')).toBeUndefined();
    });

    it('evicts the oldest listing once over capacity', () => {
      const jobs = Array.from(
        { length: LISTING_CACHE_MAX_ENTRIES + 1 },
        (_, i) => listing({ id: `job-${i}` }),
      );
      cache.putListings(jobs);

      expect(cache.getListing('jsearch', 'job-0')).toBeUndefined();
      expect(cache.getListing('jsearch', 'job-1')).toBe(jobs[1]);
      expect(
        cache.getListing('jsearch', `job-${LISTING_CACHE_MAX_ENTRIES}`),
      ).toBe(jobs[LISTING_CACHE_MAX_ENTRIES]);
    });

    it('skips null entries and listings without an id', () => {
      cache.putListings([
        null as unknown as JobListing,
        listing({ id: '' }),
        listing({ id: 'ok' }),
      ]);

      expect(cache.getListing('jsearch', '')).toBeUndefined();
      expect(cache.getListing('jsearch', 'ok')).toBeDefined();
    });
  });

  describe('clear', () => {
    it('drops search results and listings', () => {
      cache.setSearchResults('jsearch', { query: 'q' }, [listing()]);
      cache.putListings([listing()]);

      cache.clear();

      expect(cache.getSearchResults('jsearch', { query: 'q' })).toBeUndefined();
      expect(cache.getListing('jsearch', 'job-1')).toBeUndefined();
    });
  });

  it('uses the real clock by default', () => {
    const realCache = new JobListingCacheService();
    realCache.putListings([listing()]);

    expect(realCache.getListing('jsearch', 'job-1')).toBeDefined();
  });
});
