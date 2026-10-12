import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';
import {
  CAREERJET_LOCALES,
  CAREERJET_PAGING,
  CareerjetProvider,
  DEFAULT_CAREERJET_FRAGMENT_SIZE,
  DEFAULT_CAREERJET_QUERY_TTL_MS,
  careerjetArrangement,
  careerjetFragmentSize,
  careerjetJobId,
  careerjetRemoteReach,
} from './careerjet.provider';
import { isCountryCode } from '../countries/countries.util';
import { JobProviderError } from '../errors/job-errors';

// Mock axios: the real Careerjet API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

type RawJob = Record<string, unknown>;

/** Real `locale_code=es_AR` responses (2026-10-09). */
function fixture(name: string): { type: string; jobs: RawJob[] } {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as { type: string; jobs: RawJob[] };
}
const DESARROLLADOR = fixture('careerjet-es_AR-desarrollador');
const REACT_DEVELOPER = fixture('careerjet-es_AR-react-developer');

const KEY = 'test-key-not-real';
const REFERER = 'https://curri-ai.com/jobs';
const CLIENT = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' };

/** One job based on a real one, with overrides. */
function job(overrides: RawJob = {}): RawJob {
  return { ...DESARROLLADOR.jobs[7], ...overrides };
}

function response(jobs: unknown[]) {
  return { data: { type: 'JOBS', hits: jobs.length, jobs } };
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: {
    status?: number;
    code?: string;
    data?: unknown;
    headers?: Record<string, string>;
  } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    response:
      options.status === undefined
        ? undefined
        : {
            status: options.status,
            data: options.data,
            headers: options.headers ?? {},
          },
  });
}

/** Settles a promise while fake timers drive the retry delay. */
async function settleWithTimers(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

describe('CareerjetProvider', () => {
  let provider: CareerjetProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  /** A search of Argentina for the end user. */
  const searchAr = (query = 'react developer', target = provider) =>
    target.search({ query, filters: { country: 'AR' } }, { client: CLIENT });

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.CAREERJET_API_KEY = KEY;
    process.env.CAREERJET_REFERER = REFERER;
    delete process.env.CAREERJET_API_BASE_URL;
    delete process.env.CAREERJET_QUERY_TTL_MS;
    delete process.env.CAREERJET_FRAGMENT_SIZE;
    // Request spacing is the RequestSpacer's; keep the rest immediate.
    process.env.CAREERJET_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new CareerjetProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('configuration', () => {
    it('credits Careerjet, is not syndicated and needs the end user', () => {
      expect(provider.source).toBe('careerjet');
      expect(provider.attributionName).toBe('Careerjet');
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.publicBoard).toBe(true);
      expect(provider.requiresClient).toBe(true);
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('calls the API with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://search.api.careerjet.net',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('keeps query-log entries 6 hours unless CAREERJET_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_CAREERJET_QUERY_TTL_MS);
      expect(DEFAULT_CAREERJET_QUERY_TTL_MS).toBe(6 * 60 * 60 * 1000);

      process.env.CAREERJET_QUERY_TTL_MS = '60000';
      expect(new CareerjetProvider().queryLogTtlMs).toBe(60000);
      process.env.CAREERJET_QUERY_TTL_MS = 'soon';
      expect(new CareerjetProvider().queryLogTtlMs).toBe(
        DEFAULT_CAREERJET_QUERY_TTL_MS,
      );
    });

    it('asks for 400-character excerpts unless CAREERJET_FRAGMENT_SIZE says otherwise', async () => {
      expect(DEFAULT_CAREERJET_FRAGMENT_SIZE).toBe(400);
      process.env.CAREERJET_FRAGMENT_SIZE = ' 800 ';
      const custom = new CareerjetProvider();
      mockGet.mockResolvedValue({ data: { type: 'JOBS', jobs: [] } });

      await searchAr('react developer', custom);

      expect(mockGet.mock.calls[0][1]).toMatchObject({
        params: { fragment_size: '800' },
      });
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('sends no fragment_size when CAREERJET_FRAGMENT_SIZE is 0, quietly', async () => {
      process.env.CAREERJET_FRAGMENT_SIZE = '0';
      const off = new CareerjetProvider();
      mockGet.mockResolvedValue({ data: { type: 'JOBS', jobs: [] } });

      await searchAr('react developer', off);

      const { params } = mockGet.mock.calls[0][1] as {
        params: Record<string, string>;
      };
      expect(params).not.toHaveProperty('fragment_size');
      expect(params).toMatchObject({ keywords: 'react developer' });
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it.each(['', 'long', '2001', '1.5', '-3', '-0'])(
      'falls back to 400 with one warning for CAREERJET_FRAGMENT_SIZE %j',
      (raw) => {
        const warn = jest.fn();
        expect(careerjetFragmentSize(raw, { warn })).toBe(400);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('CAREERJET_FRAGMENT_SIZE');
      },
    );

    it('takes 0 or 1 to 2000 for CAREERJET_FRAGMENT_SIZE, and unset quietly as 400', () => {
      const warn = jest.fn();
      expect(careerjetFragmentSize('0', { warn })).toBe(0);
      expect(careerjetFragmentSize('1', { warn })).toBe(1);
      expect(careerjetFragmentSize('2000', { warn })).toBe(2000);
      expect(careerjetFragmentSize(undefined, { warn })).toBe(400);
      expect(warn).not.toHaveBeenCalled();
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('maps the required countries to Careerjet locales', () => {
      expect(CAREERJET_LOCALES).toMatchObject({
        AR: 'es_AR',
        MX: 'es_MX',
        CL: 'es_CL',
        CO: 'es_CO',
        PE: 'es_PE',
        UY: 'es_UY',
        BR: 'pt_BR',
        ES: 'es_ES',
        US: 'en_US',
        GB: 'en_GB',
        CA: 'en_CA',
        DE: 'de_DE',
        FR: 'fr_FR',
        IT: 'it_IT',
        AU: 'en_AU',
        IN: 'en_IN',
      });
      for (const [country, locale] of Object.entries(CAREERJET_LOCALES)) {
        expect(isCountryCode(country)).toBe(true);
        expect(locale).toMatch(/^[a-z]{2}_[A-Z]{2}$/);
      }
    });
  });

  describe('canSearch', () => {
    it.each([
      ['AR', true, true],
      ['AR', false, false],
      ['BS', true, false],
      [undefined, true, false],
    ])(
      'for country %p with an end user %p is %p',
      (country, hasClient, expected) => {
        expect(
          provider.canSearch(
            { query: 'react', filters: { country } },
            { hasClient },
          ),
        ).toBe(expected);
      },
    );
  });

  describe('paging', () => {
    /** Page `page` of an Argentina search for the end user. */
    const pageAr = (page: number, client: typeof CLIENT | null = CLIENT) =>
      provider.searchPage(
        { query: 'react developer', filters: { country: 'AR' } },
        client ? { client, page } : { page },
      );

    it('pages 20 jobs at a time, pages 1 to 10', () => {
      expect(provider.paging).toBe(CAREERJET_PAGING);
      expect(CAREERJET_PAGING).toEqual({ pageSize: 20, maxPages: 10 });
    });

    it('asks for the page and reads hasMore from the raw pages', async () => {
      mockGet
        .mockResolvedValueOnce({ data: DESARROLLADOR })
        .mockResolvedValueOnce({ data: { ...DESARROLLADOR, pages: 3 } });

      const third = await pageAr(3);
      const last = await pageAr(3);

      // Every page carries the end user, as Careerjet requires.
      expect(mockGet.mock.calls[0][1]).toMatchObject({
        params: {
          page: '3',
          page_size: '20',
          user_ip: CLIENT.ip,
          user_agent: CLIENT.userAgent,
        },
      });
      expect(third.hasMore).toBe(true);
      expect(third.listings.length).toBeGreaterThan(0);
      expect(last.hasMore).toBe(false);
    });

    it('falls back to hits, then to a full page', async () => {
      mockGet
        .mockResolvedValueOnce({ data: { type: 'JOBS', hits: 45, jobs: [] } })
        .mockResolvedValueOnce({ data: { type: 'JOBS', hits: 45, jobs: [] } })
        .mockResolvedValueOnce({
          data: { type: 'JOBS', jobs: DESARROLLADOR.jobs },
        })
        .mockResolvedValueOnce({
          data: { type: 'JOBS', jobs: DESARROLLADOR.jobs.slice(1) },
        });

      expect((await pageAr(2)).hasMore).toBe(true);
      expect((await pageAr(3)).hasMore).toBe(false);
      expect((await pageAr(1)).hasMore).toBe(true);
      expect((await pageAr(1)).hasMore).toBe(false);
    });

    it('reads hasMore before repeated jobs are dropped', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          type: 'JOBS',
          pages: 5,
          jobs: Array.from({ length: 20 }, () => job()),
        },
      });

      const page = await pageAr(1);

      expect(page.listings).toHaveLength(1);
      expect(page.hasMore).toBe(true);
    });

    it('reports the newest raw date of the page', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          type: 'JOBS',
          pages: 5,
          jobs: [
            job({ date: 'Wed, 07 Oct 2026 22:56:59 GMT' }),
            job({ date: 'Fri, 09 Oct 2026 08:00:00 GMT', title: 'Other' }),
            job({ date: 'not a date', title: 'Undated' }),
          ],
        },
      });

      const page = await pageAr(1);

      expect(page.newestPostedAt).toEqual(new Date('2026-10-09T08:00:00.000Z'));
    });

    it('never goes past page 10', async () => {
      mockGet.mockResolvedValueOnce({ data: DESARROLLADOR });

      expect((await pageAr(10)).hasMore).toBe(false);
      await expect(pageAr(11)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('has no more after a LOCATIONS answer or without an end user', async () => {
      mockGet.mockResolvedValueOnce({ data: { type: 'LOCATIONS', pages: 4 } });

      await expect(pageAr(1)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      await expect(pageAr(2, null)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('search request', () => {
    it("searches the country's site with the end user's IP and User-Agent", async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search(
        { query: ' react developer ', filters: { country: 'AR' } },
        { client: CLIENT },
      );

      expect(mockGet).toHaveBeenCalledWith('/v4/query', {
        params: {
          locale_code: 'es_AR',
          keywords: 'react developer',
          sort: 'relevance',
          page_size: '20',
          page: '1',
          fragment_size: '400',
          user_ip: '203.0.113.7',
          user_agent: 'Mozilla/5.0 (test)',
        },
        signal: undefined,
        headers: {
          Authorization: `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`,
          Referer: REFERER,
        },
      });
    });

    it.each([
      ['MX', 'es_MX'],
      ['BR', 'pt_BR'],
      ['US', 'en_US'],
      ['BE', 'nl_BE'],
    ])('uses the %s site %s', async (country, locale) => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search(
        { query: 'react', filters: { country } },
        { client: CLIENT },
      );

      expect(mockGet).toHaveBeenCalledWith(
        '/v4/query',
        expect.objectContaining({
          params: expect.objectContaining({ locale_code: locale }),
        }),
      );
    });

    it('makes no request without an end user, a Location or a site for it', async () => {
      await expect(
        provider.search({ query: 'react', filters: { country: 'AR' } }),
      ).resolves.toEqual([]);
      await expect(
        provider.search({ query: 'react' }, { client: CLIENT }),
      ).resolves.toEqual([]);
      await expect(
        provider.search(
          { query: 'react', filters: { country: 'BS' } },
          { client: CLIENT },
        ),
      ).resolves.toEqual([]);

      expect(mockGet).not.toHaveBeenCalled();
    });

    it.each(['CAREERJET_API_KEY', 'CAREERJET_REFERER'])(
      'fails as not_configured without %s',
      async (name) => {
        delete process.env[name];

        const error = await searchAr('react', new CareerjetProvider()).catch(
          (e: unknown) => e,
        );

        expect((error as JobProviderError).kind).toBe('not_configured');
        expect(mockGet).not.toHaveBeenCalled();
      },
    );
  });

  describe('mapping the saved real responses', () => {
    it('maps every job once, with a stable id and a short description', async () => {
      mockGet.mockResolvedValue({ data: DESARROLLADOR });

      const first = await searchAr('desarrollador de software');
      const again = await searchAr('desarrollador de software');

      // Jobs 2 and 8, and 12 and 14, are the same title, company and place.
      expect(DESARROLLADOR.jobs).toHaveLength(20);
      expect(first).toHaveLength(18);
      expect(first.map((listing) => listing.id)).toEqual(
        again.map((listing) => listing.id),
      );
      for (const listing of first) {
        expect(listing.id).toMatch(/^[0-9a-f]{32}$/);
        expect(listing).toMatchObject({
          source: 'careerjet',
          descriptionComplete: false,
          country: 'AR',
        });
        expect(listing.url).toMatch(/^https:\/\/jobviewtrack\.com\//);
        expect(listing.description).not.toMatch(/<[a-z/][^>]*>/i);
        expect(listing.employmentType).toBeUndefined();
      }
    });

    it('reads hybrid and remote work from titles and excerpts', async () => {
      mockGet.mockResolvedValueOnce({ data: DESARROLLADOR });
      const listings = await searchAr('desarrollador de software');
      const byTitle = (title: string) =>
        listings.find((listing) => listing.title === title);

      expect(
        byTitle('Desarrollador Semi Senior De Software – Híbrido (3D/2R)'),
      ).toMatchObject({
        location: 'Hybrid: Buenos Aires',
        isRemote: false,
      });
      expect(
        byTitle(
          'Desarrollador/A De Software - Remoto, Contratista Independiente',
        ),
      ).toMatchObject({
        location: 'Remote: Argentina',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        country: 'AR',
      });
      expect(byTitle('Desarrollador/A De Software Semi Senior')).toMatchObject({
        location: 'Buenos Aires',
        isRemote: false,
        company: 'Hipodromo Palermo',
        postedDate: new Date(String(DESARROLLADOR.jobs[7].date)),
      });
      expect(byTitle('Desarrollador de Software')?.company).toBe(
        'Unknown Company',
      );
    });

    it('opens remote jobs to the searched country unless the title says otherwise', async () => {
      mockGet.mockResolvedValueOnce({ data: REACT_DEVELOPER });

      const listings = await searchAr();
      const byTitle = new Map(
        listings.map((listing) => [listing.title, listing]),
      );

      expect(
        byTitle.get('Senior React/Node Developer - Work From Anywhere'),
      ).toMatchObject({
        isRemote: true,
        remoteScope: 'worldwide',
        locationRestrictions: [],
        location: 'Remote, worldwide',
      });
      expect(byTitle.get('Frontend Developer SR REACT- Hibrido')).toMatchObject(
        {
          isRemote: false,
          location: 'Hybrid: Buenos Aires',
        },
      );
      expect(
        byTitle.get('Remote Senior Fullstack Developer | Api & React Expert'),
      ).toMatchObject({
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        location: 'Remote: Argentina',
      });
      const remote = listings.filter((listing) => listing.isRemote);
      expect(remote.length).toBeGreaterThan(2);
      expect(remote.every((listing) => listing.remoteScope !== 'unknown')).toBe(
        true,
      );
    });

    it('reads a LOCATIONS answer as no results', async () => {
      mockGet.mockResolvedValueOnce({
        data: { type: 'LOCATIONS', locations: ['Córdoba', 'Córdoba, Spain'] },
      });

      await expect(searchAr()).resolves.toEqual([]);
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: RawJob) {
      mockGet.mockResolvedValueOnce(response([job(overrides)]));
      const [listing] = await searchAr();
      return listing;
    }

    it.each([
      ['Y', 1, 'year'],
      ['M', 12, 'month'],
      ['W', 52, 'week'],
      ['D', 260, 'day'],
      ['H', 2080, 'hour'],
    ])(
      'annualizes a salary of type %s, posted per %s',
      async (type, multiplier, posted) => {
        const listing = await mapOne({
          salary_min: 1000,
          salary_max: '1500',
          salary_type: type,
          salary_currency_code: 'ARS',
        });

        expect(listing).toMatchObject({
          salaryMin: 1000 * multiplier,
          salaryMax: 1500 * multiplier,
          salaryCurrency: 'ARS',
          salaryPeriod: posted,
        });
      },
    );

    it('drops amounts of an unknown period or that are not numbers', async () => {
      expect(
        await mapOne({ salary_min: 1000, salary_type: 'X' }),
      ).toMatchObject({ salaryMin: undefined });
      expect(
        await mapOne({ salary_min: 'a lot', salary_type: 'Y' }),
      ).toMatchObject({ salaryMin: undefined });
    });

    it('keeps the same id for the same job whatever its tracking URL', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ url: 'https://jobviewtrack.com/v2/aaa' }),
          job({ url: 'https://jobviewtrack.com/v2/bbb' }),
          job({ locations: 'Rosario', url: 'https://jobviewtrack.com/v2/ccc' }),
        ]),
      );

      const listings = await searchAr();

      expect(listings.map((listing) => listing.url)).toEqual([
        'https://jobviewtrack.com/v2/aaa',
        'https://jobviewtrack.com/v2/ccc',
      ]);
    });

    it('skips jobs whose URL is not a Careerjet link', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ url: 'https://evil.example/v2/1', title: 'A' }),
          job({ url: 'https://jobviewtrack.com.evil.example/1', title: 'B' }),
          job({ url: 'javascript:alert(1)', title: 'C' }),
          job({ url: 'https://www.jobviewtrack.com/v2/1', title: 'D' }),
          null,
          job({ title: 'E' }),
        ]),
      );

      const listings = await searchAr();

      expect(listings.map((listing) => listing.title)).toEqual(['D', 'E']);
    });
  });

  describe('errors', () => {
    it('throws invalid_response when jobs is not an array', async () => {
      mockGet.mockResolvedValueOnce({ data: { type: 'JOBS', jobs: 'none' } });

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
    });

    it('reports a 403 as not_configured with its reason, logged once', async () => {
      mockGet.mockRejectedValue(
        axiosError('Forbidden', {
          status: 403,
          data: {
            message: 'Undeclared referrer. Please add a Referer header.',
          },
        }),
      );

      const first = await searchAr('one').catch((e: unknown) => e);
      await searchAr('two').catch((e: unknown) => e);

      expect((first as JobProviderError).kind).toBe('not_configured');
      expect((first as Error).message).toContain('Undeclared referrer');
      expect(mockGet).toHaveBeenCalledTimes(2);
      const logged = mockWarn.mock.calls.filter(([message]: [string]) =>
        message.includes('Undeclared referrer'),
      );
      expect(logged).toHaveLength(1);
    });

    it('never logs the end user IP', async () => {
      mockGet.mockRejectedValue(
        axiosError('Forbidden', {
          status: 403,
          data: 'Missing param user_ip or user_agent',
        }),
      );

      await searchAr().catch(() => undefined);

      expect(JSON.stringify(mockWarn.mock.calls)).not.toContain(CLIENT.ip);
    });

    it.each([
      ['a 403 echoing them', { status: 403 }],
      ['a 400', { status: 400 }],
      ['a timeout', { code: 'ECONNABORTED' }],
      ['a network error', { code: 'ECONNRESET' }],
    ])(
      'keeps the end user IP and User-Agent out of the error of %s',
      async (_label, options) => {
        jest.useFakeTimers();
        // An AxiosError carries the request parameters in its config.
        mockGet.mockRejectedValue(
          Object.assign(
            axiosError(`Refused ${CLIENT.ip} (${CLIENT.userAgent})`, {
              ...options,
              data: `Unauthorized user ${CLIENT.ip} ${CLIENT.userAgent}`,
            }),
            {
              config: {
                params: { user_ip: CLIENT.ip, user_agent: CLIENT.userAgent },
              },
            },
          ),
        );

        const error = await settleWithTimers(searchAr());

        expect(error).toBeInstanceOf(JobProviderError);
        const seen = inspect(error, { depth: 20, showHidden: true });
        expect(seen).not.toContain(CLIENT.ip);
        expect(seen).not.toContain(CLIENT.userAgent);
        expect((error as Error).cause).toBeUndefined();
        expect(JSON.stringify(mockWarn.mock.calls)).not.toContain(CLIENT.ip);
      },
    );

    it('fails fast on 400 (unsupported locale)', async () => {
      mockGet.mockRejectedValueOnce(axiosError('Bad Request', { status: 400 }));

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('retries a 5xx once, one second later', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
        .mockResolvedValueOnce(response([job()]));

      const pending = searchAr();
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toHaveLength(1);
    });

    it('reports a request timeout as timeout after its retry', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('timeout', { code: 'ECONNABORTED' }),
      );

      const error = await settleWithTimers(searchAr());

      expect((error as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('pauses every request after a 429 for its Retry-After', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValueOnce(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
      );
      mockGet.mockResolvedValue(response([]));

      const first = await searchAr('one').catch((e: unknown) => e);
      expect((first as JobProviderError).kind).toBe('rate_limited');

      const refused = await provider
        .search(
          { query: 'two', filters: { country: 'AR' } },
          { client: CLIENT, deadline: Date.now() + 10_000 },
        )
        .catch((e: unknown) => e);
      expect((refused as JobProviderError).kind).toBe('rate_limited');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });
});

describe('careerjetJobId', () => {
  it('ignores case, accents and spacing, and is 32 hex characters', () => {
    const id = careerjetJobId(
      'es_AR',
      'Desarrollador Python',
      'Acme',
      'Córdoba',
    );

    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(
      careerjetJobId('es_AR', '  desarrollador   PYTHON ', 'ACME', 'Cordoba'),
    ).toBe(id);
    expect(
      careerjetJobId('es_AR', 'Desarrollador Python', 'Acme', 'Rosario'),
    ).not.toBe(id);
  });

  it('keeps the same job of two Careerjet sites apart', () => {
    expect(careerjetJobId('es_AR', 'Developer', 'Acme', 'Remote')).not.toBe(
      careerjetJobId('es_MX', 'Developer', 'Acme', 'Remote'),
    );
  });
});

describe('careerjetArrangement', () => {
  it.each([
    ['Desarrollador Semi Senior - Híbrido (3D/2R)', '', 'hybrid'],
    ['Net Developer Senior-Hibrido-Cap. Federal', '', 'hybrid'],
    ['Backend developer', 'Modalidad híbrida, 3 días en oficina', 'hybrid'],
    ['Hybrid React Developer', '', 'hybrid'],
    ['Cloud Engineer', 'Experience with hybrid cloud platforms', 'onsite'],
    ['Desarrollador/a Remoto/a', '', 'remote'],
    ['Desarrollador/a De Software - Remoto, Contratista', '', 'remote'],
    ['Remote Senior Fullstack Developer | Api & React Expert', '', 'remote'],
    ['Java Developer', 'Trabajo 100% remoto desde tu casa', 'remote'],
    ['Java Developer', 'Ofrecemos trabajo remoto', 'remote'],
    ['Java Developer', 'Fully remote position for LATAM', 'remote'],
    ['Java Developer', 'Teletrabajo', 'remote'],
    ['Senior React/Node Developer - Work From Anywhere', '', 'remote'],
    ['Remote, from anywhere', '', 'remote'],
    ['Remote - work from anywhere in the US', '', 'remote'],
    ['Java Developer', 'Puesto presencial, no remoto', 'onsite'],
    ['Puesto presencial, no remoto', '', 'onsite'],
    ['Java Developer', 'Sin home office', 'onsite'],
    ['Java Developer', 'Collaborate with remote teams across the US', 'onsite'],
    ['Remote Sensing Analyst', 'Satellite remote sensing data', 'onsite'],
    ['Java Developer', 'Incluye 1 dia de home office por semana', 'onsite'],
    ['Java Developer', 'This is not a remote position', 'onsite'],
    ['Home office los viernes', '', 'onsite'],
    ['Desarrollador Java en oficina', '', 'onsite'],
    ['Remotely located servers engineer', '', 'onsite'],
  ])('reads %p with %p as %s', (title, excerpt, expected) => {
    expect(careerjetArrangement(title, excerpt)).toBe(expected);
  });
});

describe('careerjetRemoteReach', () => {
  const AR = ['AR'];

  it.each([
    // Real titles of the es_AR samples and the user's run.
    [
      'Remote Senior Fullstack Developer | Api & React Expert',
      AR,
      'Remote: Argentina',
    ],
    ['Desarrollador/a Remoto/a', AR, 'Remote: Argentina'],
    [
      'Desarrollador/a De Software - Remoto, Contratista Independiente Santa Fe',
      AR,
      'Remote: Argentina',
    ],
    [
      'Senior Full-Stack Developer - Remote, React/Java (Rincón de los Sauces)',
      AR,
      'Remote: Argentina',
    ],
    [
      'Remote Senior Full-Stack Developer - Api & React/Angular (Santa Fe)',
      AR,
      'Remote: Argentina',
    ],
    ['Frontend Developer SR REACT - Remoto', AR, 'Remote: Argentina'],
    ['IT Support Analyst - Remote', AR, 'Remote: Argentina'],
    ['Empresa que usa React busca dev remoto', AR, 'Remote: Argentina'],
    // Countries named in the title.
    ['Backend Engineer - Remote - USA', ['US'], 'Remote: United States'],
    ['Remote - work from anywhere in the US', ['US'], 'Remote: United States'],
    ['React Developer (Remote, UK)', ['GB'], 'Remote: United Kingdom'],
    [
      'Remote Developer - United States or Canada',
      ['CA', 'US'],
      'Remote: Canada, United States',
    ],
    ['Desarrollador remoto - Chile', ['CL'], 'Remote: Chile'],
    ['Desarrollador Remoto Argentina', AR, 'Remote: Argentina'],
    // Places that are no country, or negated: the searched country.
    ['Remote Nurse - New Mexico', AR, 'Remote: Argentina'],
    ['Developer, Jersey City (Remote)', AR, 'Remote: Argentina'],
    ['Atlanta, Georgia - Remote Developer', AR, 'Remote: Argentina'],
    ['Remote Engineer - Panama City', AR, 'Remote: Argentina'],
    ['Chad Smith Recruiting - Remote Engineer', AR, 'Remote: Argentina'],
    ['Remote Developer (not US)', AR, 'Remote: Argentina'],
    // Spanish and Portuguese names.
    ['Remoto - España', ['ES'], 'Remote: Spain'],
    ['Remote Brasil', ['BR'], 'Remote: Brazil'],
    ['Desarrollador Remoto - EEUU', ['US'], 'Remote: United States'],
    ['Trabajo remoto Reino Unido', ['GB'], 'Remote: United Kingdom'],
  ])('restricts %p to %p', (title, codes, location) => {
    expect(careerjetRemoteReach(title, 'AR')).toEqual({
      remoteScope: 'restricted',
      locationRestrictions: codes,
      location,
    });
  });

  it.each([
    'Remoto LATAM - Desarrollador React',
    'Senior Developer (Latin America, remote)',
    'Remoto Latinoamérica',
  ])('restricts %p to the region named', (title) => {
    const reach = careerjetRemoteReach(title, 'AR');

    expect(reach.remoteScope).toBe('restricted');
    expect(reach.locationRestrictions).toEqual(
      expect.arrayContaining(['AR', 'BR', 'MX']),
    );
    expect(reach.locationRestrictions).not.toContain('US');
    expect(reach.location).toMatch(
      /^Remote: (LATAM|Latin America|Latinoamérica)$/,
    );
  });

  it.each([
    'Senior React/Node Developer - Work From Anywhere',
    'Remote Engineer - Worldwide',
    'Developer, anywhere in the world',
    'Global Remote Backend Engineer',
    'Desarrollador remoto desde cualquier parte del mundo',
  ])('opens %p to anyone', (title) => {
    expect(careerjetRemoteReach(title, 'AR')).toEqual({
      remoteScope: 'worldwide',
      locationRestrictions: [],
      location: 'Remote, worldwide',
    });
  });

  it('uses the searched country of another site', () => {
    expect(careerjetRemoteReach('Desarrollador Remoto', 'MX')).toEqual({
      remoteScope: 'restricted',
      locationRestrictions: ['MX'],
      location: 'Remote: Mexico',
    });
  });

  it('does not read "not worldwide" as worldwide', () => {
    expect(
      careerjetRemoteReach('Remote Developer (not worldwide)', 'AR'),
    ).toMatchObject({ remoteScope: 'restricted', locationRestrictions: AR });
  });
});
