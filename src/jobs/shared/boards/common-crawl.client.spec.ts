import axios from 'axios';
import {
  COMMON_CRAWL_INDEX_ORIGIN,
  CommonCrawlClient,
  type CrawlPageRead,
} from './common-crawl.client';
import { BOARD_INDEX_USER_AGENT } from './readers/board-index-clients';

// Mock axios: no request leaves the test.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn(), post: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: mockWarn,
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

const CRAWL = 'CC-MAIN-2026-39';

/** An index page body: one CDX line per URL, as the index writes them. */
function page(...urls: string[]): string {
  return urls.map((url) => `{"url": "${url}", "status": "200"}\n`).join('');
}

/** An error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: { status?: number; code?: string } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    config: {},
    response:
      options.status === undefined
        ? undefined
        : { status: options.status, data: message, headers: {} },
  });
}

/** Settles a promise while fake timers drive the spacing, retries and waits. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await jest.runAllTimersAsync();
  const outcome = await settled;
  if ('error' in outcome) {
    throw outcome.error;
  }
  return outcome.value;
}

describe('CommonCrawlClient', () => {
  let mockGet: jest.Mock;
  /** When each request started (fake clock). */
  let startedAt: number[];

  /** Answers the requests in turn: a body, or an error to throw. */
  function answer(...answers: unknown[]): void {
    for (const next of answers) {
      mockGet.mockImplementationOnce(() => {
        startedAt.push(Date.now());
        return next instanceof Error
          ? Promise.reject(next)
          : Promise.resolve({ data: next });
      });
    }
  }

  beforeEach(() => {
    jest.useFakeTimers();
    startedAt = [];
    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({
      get: mockGet,
      post: jest.fn(),
    });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );
    mockWarn.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('asks the index with its own User-Agent', () => {
    new CommonCrawlClient();

    expect(axios.create).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: COMMON_CRAWL_INDEX_ORIGIN,
        headers: expect.objectContaining({
          'User-Agent': BOARD_INDEX_USER_AGENT,
        }) as unknown,
      }),
    );
  });

  describe('listCrawls', () => {
    it('puts the newest crawl by id first, whatever the order of collinfo', async () => {
      answer([
        { id: 'CC-MAIN-2026-34', name: 'August 2026 Index', 'cdx-api': 'a' },
        { id: 'CC-MAIN-2009-2010', name: 'old', 'cdx-api': 'b' },
        {
          id: CRAWL,
          name: 'September 2026 Index',
          'cdx-api': `${COMMON_CRAWL_INDEX_ORIGIN}/${CRAWL}-index`,
        },
        { id: 'CC-MAIN-2025-51', name: 'December 2025 Index', 'cdx-api': 'c' },
        { id: 'CC-MAIN-2026-05', name: 'January 2026 Index', 'cdx-api': 'd' },
      ]);

      const crawls = await settle(new CommonCrawlClient().listCrawls());

      expect(crawls.map((crawl) => crawl.id)).toEqual([
        CRAWL,
        'CC-MAIN-2026-34',
        'CC-MAIN-2026-05',
        'CC-MAIN-2025-51',
        'CC-MAIN-2009-2010',
      ]);
      expect(crawls[0]).toEqual({
        id: CRAWL,
        name: 'September 2026 Index',
        cdxApi: `${COMMON_CRAWL_INDEX_ORIGIN}/${CRAWL}-index`,
      });
      expect(mockGet).toHaveBeenCalledWith('/collinfo.json', {
        params: {},
        signal: undefined,
      });
    });

    it('fails on an answer that is no list', async () => {
      answer({ error: 'down' });

      await expect(
        settle(new CommonCrawlClient().listCrawls()),
      ).rejects.toMatchObject({ kind: 'invalid_response' });
    });
  });

  describe('readHostPage', () => {
    it('ends the reads at two equal line counts', async () => {
      const body = page(
        'https://jobs.lever.co/spotify/1',
        'https://jobs.lever.co/spotify/2',
        'https://jobs.lever.co/plaid',
      );
      answer(body, body);

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read).toEqual<CrawlPageRead>({
        host: 'jobs.lever.co',
        page: 0,
        reads: [3, 3],
        stable: true,
        slugs: [
          { slug: 'spotify', captures: 2 },
          { slug: 'plaid', captures: 1 },
        ],
      });
      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(mockGet).toHaveBeenCalledWith(`/${CRAWL}-index`, {
        params: {
          url: 'jobs.lever.co/*',
          output: 'json',
          fl: 'url,status',
          page: '0',
        },
        signal: undefined,
      });
      // 3 s between requests.
      expect(startedAt[1] - startedAt[0]).toBe(3_000);
    });

    it('merges the slugs of four unequal reads and marks the page unstable', async () => {
      answer(
        page('https://jobs.lever.co/a/1', 'https://jobs.lever.co/beta/1'),
        page('https://jobs.lever.co/a/1'),
        page(
          'https://jobs.lever.co/a/1',
          'https://jobs.lever.co/beta/1',
          'https://jobs.lever.co/c/1',
        ),
        page(
          'https://jobs.lever.co/a/1',
          'https://jobs.lever.co/e/1',
          'https://jobs.lever.co/e/2',
          'https://jobs.lever.co/e/3',
        ),
      );

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 2),
      );

      expect(read.reads).toEqual([2, 1, 3, 4]);
      expect(read.stable).toBe(false);
      expect(read.error).toBeUndefined();
      expect(read.slugs).toEqual([
        { slug: 'a', captures: 1 },
        { slug: 'beta', captures: 1 },
        { slug: 'c', captures: 1 },
        { slug: 'e', captures: 3 },
      ]);
      expect(mockGet).toHaveBeenCalledTimes(4);
    });

    it('reads on when two equal reads are shorter than another one', async () => {
      const full = page(
        'https://jobs.lever.co/a/1',
        'https://jobs.lever.co/b/1',
        'https://jobs.lever.co/c/1',
      );
      const short = page('https://jobs.lever.co/a/1');
      answer(full, short, short, full);

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read.reads).toEqual([3, 1, 1, 3]);
      expect(read.stable).toBe(true);
    });

    it('keeps the case, drops reserved names and malformed escapes, and prefixes EU Lever boards', async () => {
      const body = page(
        'https://jobs.eu.lever.co/Kraken/1',
        'https://jobs.eu.lever.co/kraken/2',
        'https://jobs.eu.lever.co/api/postings',
        'https://jobs.eu.lever.co/b/x',
        'https://jobs.eu.lever.co/favicon.ico',
        'https://jobs.eu.lever.co/%E0%A4%A/1',
        'https://jobs.eu.lever.co/bosch/1',
      );
      answer(body, body);

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.eu.lever.co', 0),
      );

      expect(read.reads).toEqual([7, 7]);
      expect(read.slugs).toEqual([
        { slug: 'eu:Kraken', captures: 2 },
        { slug: 'eu:bosch', captures: 1 },
      ]);
    });

    it('keeps a cased slug over the lowercase one in any read, and decodes spaces', async () => {
      answer(
        page(
          'https://jobs.ashbyhq.com/linear/1',
          'https://jobs.ashbyhq.com/flock%20safety/1',
        ),
        page(
          'https://jobs.ashbyhq.com/Linear/1',
          'https://jobs.ashbyhq.com/Flock%20Safety/1',
        ),
      );

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.ashbyhq.com', 0),
      );

      expect(read.slugs).toEqual([
        { slug: 'Linear', captures: 1 },
        { slug: 'Flock Safety', captures: 1 },
      ]);
    });

    it('skips the captures that answered 4xx, and keeps 2xx, 3xx and those without a status', async () => {
      const body = [
        { url: 'https://jobs.lever.co/gone/1', status: '404' },
        { url: 'https://jobs.lever.co/gone/2', status: '410' },
        { url: 'https://jobs.lever.co/mixed/1', status: '404' },
        { url: 'https://jobs.lever.co/mixed/2', status: '200' },
        { url: 'https://jobs.lever.co/moved/1', status: '301' },
        { url: 'https://jobs.lever.co/unknown/1' },
        { url: 'https://jobs.lever.co/revisit/1', status: '-' },
      ]
        .map((line) => `${JSON.stringify(line)}\n`)
        .join('');
      answer(body, body);

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read.reads).toEqual([7, 7]);
      expect(read.stable).toBe(true);
      expect(read.slugs).toEqual([
        { slug: 'mixed', captures: 1 },
        { slug: 'moved', captures: 1 },
        { slug: 'unknown', captures: 1 },
        { slug: 'revisit', captures: 1 },
      ]);
    });

    it('counts a one-line page the HTTP client parsed as one line', async () => {
      const line = {
        url: 'https://jobs.smartrecruiters.com/BoschGroup/1',
        status: '200',
      };
      answer(line, line);

      const read = await settle(
        new CommonCrawlClient().readHostPage(
          CRAWL,
          'jobs.smartrecruiters.com',
          0,
        ),
      );

      expect(read.reads).toEqual([1, 1]);
      expect(read.slugs).toEqual([{ slug: 'BoschGroup', captures: 1 }]);
    });

    it('counts a read that answers 404 or no line as failed: such reads never agree', async () => {
      answer(
        axiosError('No Captures found', { status: 404 }),
        '',
        axiosError('No Captures found', { status: 404 }),
        '',
      );

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read).toEqual<CrawlPageRead>({
        host: 'jobs.lever.co',
        page: 0,
        reads: [0, 0, 0, 0],
        stable: false,
        slugs: [],
        error: 'every read of the page answered 404 or no line',
      });
      expect(mockGet).toHaveBeenCalledTimes(4);
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('agrees on two equal reads around a failed one', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer(body, axiosError('No Captures found', { status: 404 }), body);

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read.reads).toEqual([1, 0, 1]);
      expect(read.stable).toBe(true);
      expect(read.error).toBeUndefined();
      expect(read.slugs).toEqual([{ slug: 'a', captures: 1 }]);
    });

    it('keeps the slugs of reads that never agree, and no error when one read had lines', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer(body, '', '', '');

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read.reads).toEqual([1, 0, 0, 0]);
      expect(read.stable).toBe(false);
      expect(read.error).toBeUndefined();
      expect(read.slugs).toEqual([{ slug: 'a', captures: 1 }]);
    });

    it('waits 5, 10 and 15 s after network errors, then fails the page', async () => {
      const first = page('https://jobs.lever.co/a/1');
      answer(
        first,
        axiosError('socket hang up', { code: 'ECONNRESET' }),
        axiosError('socket hang up', { code: 'ECONNRESET' }),
        axiosError('timeout of 60000ms exceeded', { code: 'ECONNABORTED' }),
        axiosError('Bad Gateway', { status: 502 }),
      );

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(mockGet).toHaveBeenCalledTimes(5);
      expect(
        startedAt.slice(1).map((at, index) => at - startedAt[index]),
      ).toEqual([3_000, 5_000, 10_000, 15_000]);
      // The read before the failure is kept; the page is not stable.
      expect(read.reads).toEqual([1]);
      expect(read.stable).toBe(false);
      expect(read.slugs).toEqual([{ slug: 'a', captures: 1 }]);
      expect(read.error).toContain('Bad Gateway');
    });

    it('carries on with the same read once a network error is retried', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer(
        axiosError('socket hang up', { code: 'ECONNRESET' }),
        axiosError('socket hang up', { code: 'ECONNRESET' }),
        body,
        body,
      );

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(
        startedAt.slice(1).map((at, index) => at - startedAt[index]),
      ).toEqual([5_000, 10_000, 3_000]);
      expect(read.reads).toEqual([1, 1]);
      expect(read.stable).toBe(true);
    });

    it('waits out a 503 or a 429 and reads the same page again', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer(
        axiosError('Service Unavailable', { status: 503 }),
        body,
        axiosError('Too Many Requests', { status: 429 }),
        body,
      );

      const read = await settle(
        new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0),
      );

      expect(read.reads).toEqual([1, 1]);
      expect(read.stable).toBe(true);
      // The client's default throttle pause: 60 s.
      expect(startedAt[1] - startedAt[0]).toBe(60_000);
      expect(startedAt[3] - startedAt[2]).toBe(60_000);
    });

    it('fails when aborted during a read', async () => {
      const controller = new AbortController();
      mockGet.mockImplementationOnce(() => {
        controller.abort();
        return Promise.reject(axiosError('canceled', { code: 'ERR_CANCELED' }));
      });

      await expect(
        settle(
          new CommonCrawlClient().readHostPage(CRAWL, 'jobs.lever.co', 0, {
            signal: controller.signal,
          }),
        ),
      ).rejects.toMatchObject({ kind: 'timeout' });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('readHost', () => {
    it('asks for the page count, then reads every page not skipped', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer({ pages: 3, pageSize: 5, blocks: 12 }, body, body, body, body);
      const seen: Array<[number, number]> = [];

      const read = await settle(
        new CommonCrawlClient().readHost(CRAWL, 'jobs.lever.co', {
          skipPages: new Set([1]),
          onPage: (pageRead, pages) => {
            seen.push([pageRead.page, pages]);
          },
        }),
      );

      expect(read.pages).toBe(3);
      expect(read.read.map((pageRead) => pageRead.page)).toEqual([0, 2]);
      expect(seen).toEqual([
        [0, 3],
        [2, 3],
      ]);
      expect(mockGet.mock.calls[0]).toEqual([
        `/${CRAWL}-index`,
        {
          params: {
            url: 'jobs.lever.co/*',
            output: 'json',
            fl: 'url,status',
            showNumPages: 'true',
          },
          signal: undefined,
        },
      ]);
      expect(
        mockGet.mock.calls
          .slice(1)
          .map(
            ([, config]) =>
              (config as { params: { page: string } }).params.page,
          ),
      ).toEqual(['0', '0', '2', '2']);
    });

    it('reads no page of a host the index holds no capture of', async () => {
      answer(axiosError('No Captures found', { status: 404 }));

      const read = await settle(
        new CommonCrawlClient().readHost(CRAWL, 'jobs.eu.lever.co'),
      );

      expect(read).toEqual({ host: 'jobs.eu.lever.co', pages: 0, read: [] });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('starts no page once aborted, and returns the pages read', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer({ pages: 3 }, body, body);
      const controller = new AbortController();

      const read = await settle(
        new CommonCrawlClient().readHost(CRAWL, 'jobs.lever.co', {
          signal: controller.signal,
          onPage: () => controller.abort(),
        }),
      );

      expect(read.pages).toBe(3);
      expect(read.read.map((pageRead) => pageRead.page)).toEqual([0]);
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('fails when a read cannot start before the deadline', async () => {
      const body = page('https://jobs.lever.co/a/1');
      answer({ pages: 3 }, body);

      await expect(
        settle(
          new CommonCrawlClient().readHost(CRAWL, 'jobs.lever.co', {
            deadline: Date.now() + 5_000,
          }),
        ),
      ).rejects.toMatchObject({ notSent: true });
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('fails when the page count cannot be read', async () => {
      answer({ blocks: 3 });

      await expect(
        settle(new CommonCrawlClient().readHost(CRAWL, 'jobs.lever.co')),
      ).rejects.toMatchObject({ kind: 'invalid_response' });
    });
  });
});
