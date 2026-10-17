import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { REGION_COUNTRY_CODES } from '../../countries/regions';
import { JobProviderError } from '../../errors/job-errors';
import {
  DEFAULT_GREENHOUSE_FEED_TTL_MS,
  GREENHOUSE_QUERY_LOG_TTL_MS,
  GreenhouseProvider,
} from './greenhouse.provider';
import { greenhouseContentText } from './greenhouse.mapping';
import { ATS_COMPANIES } from './ats-companies';
import type { BoardIndexSearchService } from '../../boards/board-index-search.service';

// Mock axios: the real Greenhouse API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

// Two boards instead of the real list (gitlab without a name: the feed names it).
jest.mock('./ats-companies', () => ({
  ...jest.requireActual('./ats-companies'),
  ATS_COMPANIES: {
    greenhouse: [{ slug: 'gitlab' }, { slug: 'canonical', name: 'Canonical' }],
    lever: [],
    ashby: [],
    smartrecruiters: [],
  },
}));

type Board = { jobs: Array<Record<string, unknown>> };

/** Real `GET /v1/boards/{token}/jobs?content=true` responses, trimmed. */
function fixture(name: string): Board {
  return JSON.parse(
    readFileSync(join(__dirname, '..', 'fixtures', `${name}.json`), 'utf8'),
  ) as Board;
}
const GITLAB = fixture('greenhouse-gitlab');
const CANONICAL = fixture('greenhouse-canonical');

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(status: number): Error {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, headers: {}, data: { status, error: 'Job not found' } },
  });
}

/** A board index whose site is not warm: every search takes the live path. */
const COLD_INDEX = {
  searchPage: () => Promise.resolve(null),
} as unknown as BoardIndexSearchService;

describe('greenhouseContentText', () => {
  it('undoes the entity escaping once, then reads the HTML', () => {
    expect(
      greenhouseContentText(
        '&lt;p&gt;Fish &amp;amp; chips &amp;lt;3&lt;/p&gt;&lt;ul&gt;&lt;li&gt;It&#39;s &quot;fine&quot;&lt;/li&gt;&lt;/ul&gt;',
      ),
    ).toBe('Fish & chips <3\n\n- It\'s "fine"');
  });

  it('is empty for anything but a string', () => {
    expect(greenhouseContentText(undefined)).toBe('');
  });

  it('leaves an entity for half of a surrogate pair as written, like an invalid code, never a lone surrogate', () => {
    // Left as written by the first pass; the HTML reader then decodes it
    // as HTML says, to U+FFFD, as it does an out-of-range code.
    const text = greenhouseContentText(
      '&lt;p&gt;Hi &#55357; and &#xD83D;&#xDE00; there &#128512; &#1114112;&lt;/p&gt;',
    );

    expect(text).toBe('Hi � and �� there \u{1F600} �');
    expect(/\p{Cs}/u.test(text)).toBe(false);
  });
});

describe('GreenhouseProvider', () => {
  let provider: GreenhouseProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;
  let boards: Record<string, Board | Error>;

  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    originalEnv = { ...process.env };
    delete process.env.GREENHOUSE_FEED_TTL_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.GREENHOUSE_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();

    boards = {
      '/v1/boards/gitlab/jobs': GITLAB,
      '/v1/boards/canonical/jobs': CANONICAL,
    };
    mockGet = jest.fn((path: string) => {
      const board = boards[path];
      return board instanceof Error
        ? Promise.reject(board)
        : Promise.resolve({ data: board });
    });
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new GreenhouseProvider(COLD_INDEX);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  /** Every listing of both boards (the empty query matches nothing, so a word every title has). */
  async function allListings() {
    boards['/v1/boards/gitlab/jobs'] = withTitleWord(GITLAB);
    boards['/v1/boards/canonical/jobs'] = withTitleWord(CANONICAL);
    return provider.search({ query: 'zz' });
  }

  /** A copy of `board` whose titles all end in the word "zz". */
  function withTitleWord(board: Board): Board {
    return {
      jobs: board.jobs.map((job) => ({
        ...job,
        title: `${String(job.title)} zz`,
      })),
    };
  }

  describe('configuration', () => {
    it('warns at construction when ATS_COMPANIES.greenhouse lists no company', () => {
      const lists = ATS_COMPANIES as unknown as Record<string, unknown>;
      const listed = lists.greenhouse;
      lists.greenhouse = [];
      try {
        new GreenhouseProvider(COLD_INDEX);
      } finally {
        lists.greenhouse = listed;
      }

      expect(mockWarn).toHaveBeenCalledWith(
        'Greenhouse: ATS_COMPANIES.greenhouse lists no company; its searches find nothing',
      );
    });

    it('does not warn with companies listed', () => {
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('declares its source, terms, filters and query-log freshness', () => {
      expect(provider.source).toBe('greenhouse');
      expect(
        (provider as { attributionName?: string }).attributionName,
      ).toBeUndefined();
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
      expect(provider.queryLogTtlMs).toBe(GREENHOUSE_QUERY_LOG_TTL_MS);
      expect(GREENHOUSE_QUERY_LOG_TTL_MS).toBe(60 * 60 * 1000);
    });

    it('calls the public board API with a descriptive User-Agent', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://boards-api.greenhouse.io',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('has no single-job endpoint', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('answers from the board index once the site is warm, reading no board', async () => {
      const indexed = { listings: [], hasMore: true };
      const searchPage = jest.fn().mockResolvedValue(indexed);
      provider = new GreenhouseProvider({
        searchPage,
      } as unknown as BoardIndexSearchService);

      await expect(
        provider.searchPage({ query: 'engineer' }, { page: 2 }),
      ).resolves.toBe(indexed);
      expect(searchPage).toHaveBeenCalledWith(
        'greenhouse',
        { query: 'engineer' },
        { page: 2 },
      );
      expect(mockGet).not.toHaveBeenCalled();
      expect(provider.paging).toEqual({ pageSize: 60, maxPages: 3 });
    });
  });

  describe('board requests', () => {
    it('reads each configured board once, with its descriptions', async () => {
      await provider.search({ query: 'engineer' });

      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(mockGet).toHaveBeenCalledWith(
        '/v1/boards/gitlab/jobs',
        expect.objectContaining({ params: { content: 'true' } }),
      );
      expect(mockGet).toHaveBeenCalledWith(
        '/v1/boards/canonical/jobs',
        expect.objectContaining({ params: { content: 'true' } }),
      );
    });

    it(`keeps boards ${DEFAULT_GREENHOUSE_FEED_TTL_MS / 3_600_000} hours, then reads them again`, async () => {
      await provider.search({ query: 'engineer' });
      await provider.search({ query: 'developer' });
      expect(mockGet).toHaveBeenCalledTimes(2);

      jest.setSystemTime(T0 + DEFAULT_GREENHOUSE_FEED_TTL_MS + 1);
      await provider.search({ query: 'engineer' });
      expect(mockGet).toHaveBeenCalledTimes(4);
    });

    it('reads the board freshness from GREENHOUSE_FEED_TTL_MS', async () => {
      process.env.GREENHOUSE_FEED_TTL_MS = '60000';
      provider = new GreenhouseProvider(COLD_INDEX);
      await provider.search({ query: 'engineer' });

      jest.setSystemTime(T0 + 60_001);
      await provider.search({ query: 'engineer' });
      expect(mockGet).toHaveBeenCalledTimes(4);
    });

    it('skips a board that answers 404 for a day, logging it', async () => {
      boards['/v1/boards/gitlab/jobs'] = axiosError(404);

      const found = await provider.search({ query: 'web' });
      await provider.search({ query: 'web' });

      expect(found.map((listing) => listing.company)).toEqual([
        'Canonical',
        'Canonical',
      ]);
      expect(
        mockGet.mock.calls.filter(
          ([path]) => path === '/v1/boards/gitlab/jobs',
        ),
      ).toHaveLength(1);
      expect(mockWarn).toHaveBeenCalledWith(
        'Greenhouse: feed "gitlab" not found (HTTP 404); skipped until 2026-10-15T12:00:00.000Z',
      );
      // The HTTP client leaves the expected 404 to the feed search.
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });

    it('fails as http when every board failed', async () => {
      boards['/v1/boards/gitlab/jobs'] = axiosError(500);
      boards['/v1/boards/canonical/jobs'] = axiosError(404);

      // The 500 is retried once, after the client's retry delay.
      const pending = provider
        .search({ query: 'engineer' })
        .catch((e: unknown) => e);
      await jest.runAllTimersAsync();
      const error = await pending;

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({ provider: 'greenhouse', kind: 'http' });
    });

    it('counts a board none of whose jobs can be read as failed', async () => {
      boards['/v1/boards/gitlab/jobs'] = {
        jobs: [{ id: 1, title: ' ' }, { title: 'No id' }],
      };

      const found = await provider.search({ query: 'web' });

      expect(found).toHaveLength(2);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Greenhouse: feed "gitlab" failed to load (Greenhouse board "gitlab": none of its 2 jobs could be read)',
        ),
      );
    });

    it('counts a board of unexpected shape as failed', async () => {
      boards['/v1/boards/gitlab/jobs'] = { jobs: 'nope' } as unknown as Board;

      const found = await provider.search({ query: 'web' });

      expect(found).toHaveLength(2);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Greenhouse: feed "gitlab" failed to load (Greenhouse board "gitlab" returned unexpected response structure)',
        ),
      );
    });
  });

  describe('mapping', () => {
    it('maps a remote job restricted to the countries it names', async () => {
      const listings = await allListings();

      expect(listings.find((l) => l.id === '8698330002')).toEqual({
        id: '8698330002',
        title:
          'Fullstack Engineer (TypeScript), AI Engineering: Duo Client SDK zz',
        company: 'GitLab',
        description: expect.stringContaining(
          'An overview of this role\n\nAs a Fullstack Engineer on the Duo Client SDK team',
        ),
        url: 'https://job-boards.greenhouse.io/gitlab/jobs/8698330002',
        location: 'Remote: Canada, United States',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['CA', 'US'],
        country: undefined,
        postedDate: new Date('2026-08-20T21:22:41-04:00'),
        source: 'greenhouse',
      });
    });

    it('decodes the escaped content into plain text', async () => {
      const job = (await allListings()).find((l) => l.id === '8698330002');

      expect(job?.description).toMatch(
        /^GitLab is the intelligent orchestration platform/,
      );
      expect(job?.description).not.toMatch(/[<>]|&lt;|&quot;/);
    });

    it('maps a job without a remote word as on-site in its country', async () => {
      const job = (await allListings()).find((l) => l.id === '8826920002');

      expect(job).toMatchObject({
        title: 'Senior Frontend Engineer zz',
        location: 'Bangalore, India',
        isRemote: false,
        country: 'IN',
      });
      expect(job?.remoteScope).toBeUndefined();
    });

    it('reads the offices when the location names no place', async () => {
      // "Remote", offices Canada and the United States of America.
      const job = (await allListings()).find((l) => l.id === '8871406002');

      expect(job).toMatchObject({
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['CA', 'US'],
      });
    });

    it('maps "Home based" jobs: worldwide, or restricted to a named region', async () => {
      const listings = await allListings();

      expect(listings.find((l) => l.id === '5150422')).toMatchObject({
        company: 'Canonical',
        location: 'Remote, worldwide',
        isRemote: true,
        remoteScope: 'worldwide',
        locationRestrictions: [],
        postedDate: new Date('2023-10-11T13:32:38-04:00'),
      });
      expect(listings.find((l) => l.id === '2804965')).toMatchObject({
        location: 'Remote: EMEA',
        remoteScope: 'restricted',
        locationRestrictions: [...REGION_COUNTRY_CODES.emea],
      });
    });

    it('dates a job by updated_at when it has no first_published', async () => {
      boards['/v1/boards/gitlab/jobs'] = {
        jobs: [{ ...GITLAB.jobs[0], first_published: null }],
      };

      const [job] = await provider.search({ query: 'fullstack' });

      expect(job.postedDate).toEqual(new Date('2026-09-29T10:38:50-04:00'));
    });

    it('names the company from the list when the feed does not', async () => {
      boards['/v1/boards/gitlab/jobs'] = {
        jobs: [{ ...GITLAB.jobs[0], company_name: null }],
      };

      const [job] = await provider.search({ query: 'fullstack' });

      expect(job.company).toBe('gitlab');
    });

    it('skips jobs without an id, a title or a usable URL', async () => {
      boards['/v1/boards/gitlab/jobs'] = {
        jobs: [
          { ...GITLAB.jobs[0], id: null },
          { ...GITLAB.jobs[0], title: '  ' },
          { ...GITLAB.jobs[0], absolute_url: 'javascript:alert(1)' },
          null,
        ],
      } as unknown as Board;

      expect(await provider.search({ query: 'fullstack' })).toEqual([]);
    });
  });

  describe('search', () => {
    it('keeps the jobs whose title has every word of the query, newest first', async () => {
      const found = await provider.search({ query: 'frontend engineer' });

      expect(found.map((l) => l.id)).toEqual(['8826920002', '5150422']);
    });

    it('keeps remote jobs open to the country and on-site jobs in it', async () => {
      const argentina = await provider.search({
        query: 'engineer',
        filters: { country: 'AR' },
      });
      const india = await provider.search({
        query: 'engineer',
        filters: { country: 'IN' },
      });

      expect(argentina.map((l) => l.id)).toEqual(['5150422']);
      expect(india.map((l) => l.id)).toEqual(['8826920002', '5150422']);
    });

    it('keeps remote jobs only with the remote filter', async () => {
      const found = await provider.search({
        query: 'frontend',
        filters: { remote: true },
      });

      expect(found.map((l) => l.id)).toEqual(['5150422']);
    });
  });
});
