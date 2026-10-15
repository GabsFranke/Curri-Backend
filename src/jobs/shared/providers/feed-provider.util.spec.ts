import { LoggerService } from '../../../logger/logger.service';
import { ProviderPage } from '../../interfaces/job-provider.interface';
import { JobListing, SearchQuery } from '../../types/job.types';
import { JobProviderError } from '../errors/job-errors';
import { FeedCache, FeedMissingError } from './feed-cache';
import {
  DEFAULT_FEED_MAX_MATCHES,
  FEED_PAGING,
  FeedJob,
  SearchFeedsArgs,
  searchFeeds,
} from './feed-provider.util';

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();
const DAY = 24 * 60 * 60 * 1000;

const logger = {
  warn: jest.fn(),
  log: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

/** A remote, worldwide "Frontend Developer" job posted a day ago, with overrides. */
function job(
  id: string,
  overrides: Partial<JobListing> = {},
  tags?: readonly string[],
): FeedJob {
  return {
    listing: {
      id,
      title: 'Frontend Developer',
      company: 'Acme',
      description: 'Build the web app.',
      url: `https://jobs.example/${id}`,
      location: 'Remote',
      postedDate: new Date(T0 - DAY),
      source: 'board',
      isRemote: true,
      remoteScope: 'worldwide',
      ...overrides,
    },
    tags,
  };
}

/** The ids of `listings`, in order. */
function ids(listings: JobListing[]): string[] {
  return listings.map((listing) => listing.id);
}

describe('searchFeeds', () => {
  let cache: FeedCache<readonly FeedJob[]>;

  /** Searches `feeds` (by key) for `query`, through the shared cache. */
  function searchPage(
    feeds: Record<string, readonly FeedJob[]>,
    query: SearchQuery,
    overrides: Partial<SearchFeedsArgs> = {},
  ): Promise<ProviderPage> {
    return searchFeeds({
      source: 'board',
      label: 'Board',
      keys: Object.keys(feeds),
      cache,
      load: async (key) => feeds[key],
      query,
      logger: logger as unknown as LoggerService,
      ...overrides,
    });
  }

  /** The listings of {@link searchPage}. */
  async function search(
    feeds: Record<string, readonly FeedJob[]>,
    query: SearchQuery,
    overrides: Partial<SearchFeedsArgs> = {},
  ): Promise<JobListing[]> {
    return (await searchPage(feeds, query, overrides)).listings;
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    jest.clearAllMocks();
    cache = new FeedCache<readonly FeedJob[]>({ ttlMs: 60 * 60 * 1000 });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the jobs of every feed whose title or tags match the query', async () => {
    const found = await search(
      {
        gitlab: [
          job('gl-1', { title: 'Senior Front-End Developer' }),
          job('gl-2', { title: 'Backend Developer' }),
        ],
        stripe: [
          job('st-1', { title: 'Developer' }, ['frontend']),
          job('st-2', { title: 'Frontend Engineer' }),
        ],
      },
      { query: 'frontend developer' },
    );

    expect(ids(found).sort()).toEqual(['gl-1', 'st-1']);
  });

  it('keeps remote jobs only with the remote filter', async () => {
    const feeds = {
      all: [
        job('remote'),
        job('onsite', { isRemote: false, remoteScope: undefined }),
      ],
    };

    expect(
      ids(
        await search(feeds, { query: 'frontend', filters: { remote: true } }),
      ),
    ).toEqual(['remote']);
    expect(ids(await search(feeds, { query: 'frontend' })).sort()).toEqual([
      'onsite',
      'remote',
    ]);
  });

  it('keeps remote jobs open to the country, and on-site or hybrid jobs in it', async () => {
    const onsite = { isRemote: false, remoteScope: undefined };
    const found = await search(
      {
        all: [
          job('worldwide'),
          job('unknown-reach', { remoteScope: 'unknown' }),
          job('latam', {
            remoteScope: 'restricted',
            locationRestrictions: ['AR', 'BR'],
          }),
          job('us-only', {
            remoteScope: 'restricted',
            locationRestrictions: ['US'],
          }),
          job('office-ar', { ...onsite, country: 'AR' }),
          job('office-br', { ...onsite, country: 'BR' }),
          job('office-nowhere', onsite),
        ],
      },
      { query: 'frontend', filters: { country: 'AR' } },
    );

    expect(ids(found).sort()).toEqual([
      'latam',
      'office-ar',
      'unknown-reach',
      'worldwide',
    ]);
  });

  it('sorts newest first, undated last, and keeps at most maxMatches', async () => {
    const posted = (days: number) => ({
      postedDate: new Date(T0 - days * DAY),
    });
    const feeds = {
      all: [
        job('undated', { postedDate: new Date('not a date') }),
        job('old', posted(20)),
        job('newest', posted(0)),
        job('middle', posted(5)),
      ],
    };

    expect(ids(await search(feeds, { query: 'frontend' }))).toEqual([
      'newest',
      'middle',
      'old',
      'undated',
    ]);
    expect(
      ids(await search(feeds, { query: 'frontend' }, { maxMatches: 2 })),
    ).toEqual(['newest', 'middle']);
  });

  it(`keeps at most ${DEFAULT_FEED_MAX_MATCHES} by default`, async () => {
    const many = Array.from({ length: DEFAULT_FEED_MAX_MATCHES + 5 }, (_, n) =>
      job(`job-${n}`),
    );

    expect(await search({ all: many }, { query: 'frontend' })).toHaveLength(
      DEFAULT_FEED_MAX_MATCHES,
    );
  });

  it('returns copies, so a caller cannot change the cached feed', async () => {
    const feeds = { all: [job('one')] };

    const [first] = await search(feeds, { query: 'frontend' });
    first.title = 'Changed';
    const [again] = await search(feeds, { query: 'frontend' });

    expect(again.title).toBe('Frontend Developer');
  });

  it('skips a feed not loaded by the deadline, which keeps loading for the next search', async () => {
    const slow = new Promise<readonly FeedJob[]>((resolve) => {
      setTimeout(() => resolve([job('slow-1')]), 5_000);
    });
    const load = jest.fn((key: string) =>
      key === 'slow' ? slow : Promise.resolve([job('fast-1')]),
    );
    const keys = ['fast', 'slow'];

    const first = search(
      {},
      { query: 'frontend' },
      {
        keys,
        load,
        options: { deadline: T0 + 2_000 },
      },
    );
    await jest.advanceTimersByTimeAsync(1_000);

    expect(ids(await first)).toEqual(['fast-1']);
    expect(logger.debug).toHaveBeenCalledWith(
      'Board "frontend": 1 of 2 feeds not loaded yet, 0 failed',
    );

    await jest.advanceTimersByTimeAsync(4_000);
    const second = await search({}, { query: 'frontend' }, { keys, load });

    expect(ids(second).sort()).toEqual(['fast-1', 'slow-1']);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'every feed is still loading',
      ['slow-a', 'slow-b'],
      '2 still loading, 0 failed',
      ['slow-a-1', 'slow-b-1'],
    ],
    [
      'the others failed',
      ['slow-a', 'broken'],
      '1 still loading, 1 failed',
      ['slow-a-1'],
    ],
  ])(
    'fails as timeout when no feed loaded by the deadline and %s; the next search reads them',
    async (_case, keys, counts, laterIds) => {
      const load = jest.fn((key: string) =>
        key === 'broken'
          ? Promise.reject(
              new JobProviderError('board', 'http', 'Board error: HTTP 500'),
            )
          : new Promise<readonly FeedJob[]>((resolve) => {
              setTimeout(() => resolve([job(`${key}-1`)]), 5_000);
            }),
      );

      const pending = search(
        {},
        { query: 'frontend' },
        { keys, load, options: { deadline: T0 + 2_000 } },
      ).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(1_000);
      const error = await pending;

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        provider: 'board',
        kind: 'timeout',
        message: `Board: no feed loaded in time (${counts})`,
      });

      await jest.advanceTimersByTimeAsync(4_000);
      const later = await search({}, { query: 'frontend' }, { keys, load });

      expect(ids(later)).toEqual(laterIds);
    },
  );

  it('answers the feeds that loaded when others failed, logging each failure once', async () => {
    const load = jest.fn(async (key: string) => {
      if (key === 'broken') {
        throw new JobProviderError('board', 'http', 'Board error: HTTP 500');
      }
      return [job('ok-1')];
    });
    const args = { keys: ['ok', 'broken'], load };

    const first = await search({}, { query: 'frontend' }, args);
    const second = await search({}, { query: 'frontend' }, args);

    expect(ids(first)).toEqual(['ok-1']);
    expect(ids(second)).toEqual(['ok-1']);
    expect(load).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Board: feed "broken" failed to load (Board error: HTTP 500); next try after 2026-10-14T12:10:00.000Z',
    );
    expect(logger.debug).toHaveBeenCalledWith(
      'Board "frontend": 0 of 2 feeds not loaded yet, 1 failed',
    );
  });

  it('logs a missing feed once at warn, and does not ask for it again', async () => {
    const load = jest.fn(async (key: string) => {
      if (key === 'acme') {
        throw new FeedMissingError('HTTP 404');
      }
      return [job('ok-1')];
    });
    const args = { keys: ['ok', 'acme'], load };

    await search({}, { query: 'frontend' }, args);
    await search({}, { query: 'frontend' }, args);

    expect(load.mock.calls.filter(([key]) => key === 'acme')).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Board: feed "acme" not found (HTTP 404); skipped until 2026-10-15T12:00:00.000Z',
    );
  });

  it('fails as http only when every feed failed', async () => {
    const failure = new FeedMissingError('HTTP 404');
    const load = jest.fn(async () => {
      throw failure;
    });

    const error = await search(
      {},
      { query: 'frontend' },
      { keys: ['a', 'b'], load },
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(JobProviderError);
    expect(error).toMatchObject({
      provider: 'board',
      kind: 'http',
      message: 'Board: every feed failed to load (2)',
      cause: failure,
    });
  });

  it('answers nothing, without failing, when there is no feed to search', async () => {
    await expect(searchPage({}, { query: 'frontend' })).resolves.toEqual({
      listings: [],
      hasMore: false,
    });
  });

  describe('incomplete answers', () => {
    it('is one complete page, with no more, when every feed loaded', async () => {
      const page = await searchPage(
        { a: [job('a-1')], b: [job('b-1')] },
        { query: 'frontend' },
      );

      expect(page).toEqual({ listings: expect.any(Array), hasMore: false });
      expect(ids(page.listings).sort()).toEqual(['a-1', 'b-1']);
      expect(FEED_PAGING).toEqual({
        pageSize: DEFAULT_FEED_MAX_MATCHES,
        maxPages: 1,
      });
    });

    it('is incomplete while one feed is still loading', async () => {
      const load = jest.fn((key: string) =>
        key === 'slow'
          ? new Promise<readonly FeedJob[]>((resolve) => {
              setTimeout(() => resolve([job('slow-1')]), 5_000);
            })
          : Promise.resolve([job('fast-1')]),
      );

      const pending = searchPage(
        {},
        { query: 'frontend' },
        { keys: ['fast', 'slow'], load, options: { deadline: T0 + 2_000 } },
      );
      await jest.advanceTimersByTimeAsync(1_000);

      expect(await pending).toEqual({
        listings: [expect.objectContaining({ id: 'fast-1' })],
        hasMore: false,
        incomplete: true,
      });
    });

    it('is incomplete when one feed failed', async () => {
      const load = jest.fn(async (key: string) => {
        if (key === 'broken') {
          throw new JobProviderError('board', 'http', 'Board error: HTTP 500');
        }
        return [job('ok-1')];
      });

      const page = await searchPage(
        {},
        { query: 'frontend' },
        { keys: ['ok', 'broken'], load },
      );

      expect(page.incomplete).toBe(true);
      expect(ids(page.listings)).toEqual(['ok-1']);
    });

    it('is complete when the feed left out is missing (an unknown company)', async () => {
      const load = jest.fn(async (key: string) => {
        if (key === 'acme') {
          throw new FeedMissingError('HTTP 404');
        }
        return [job('ok-1')];
      });

      const page = await searchPage(
        {},
        { query: 'frontend' },
        { keys: ['ok', 'acme'], load },
      );

      expect(page).toEqual({
        listings: [expect.objectContaining({ id: 'ok-1' })],
        hasMore: false,
      });
    });

    it('is complete when an expired feed is served stale while it reloads', async () => {
      let version = 0;
      const load = jest.fn(async () => [job(`v${++version}`)]);
      const args = { keys: ['all'], load };

      await searchPage({}, { query: 'frontend' }, args);
      jest.setSystemTime(T0 + 60 * 60 * 1000);
      const stale = await searchPage({}, { query: 'frontend' }, args);
      await jest.advanceTimersByTimeAsync(0);
      const fresh = await searchPage({}, { query: 'frontend' }, args);

      expect(stale).toEqual({
        listings: [expect.objectContaining({ id: 'v1' })],
        hasMore: false,
      });
      expect(ids(fresh.listings)).toEqual(['v2']);
      expect(load).toHaveBeenCalledTimes(2);
    });
  });
});
