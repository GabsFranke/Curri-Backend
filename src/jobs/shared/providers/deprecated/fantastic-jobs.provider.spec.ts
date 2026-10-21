import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_FANTASTIC_JOBS_LIMIT,
  DEFAULT_FANTASTIC_QUERY_TTL_MS,
  FANTASTIC_ATS_PATH,
  FANTASTIC_JB_PATH,
  FANTASTIC_MAX_DESCRIPTION_LENGTH,
  FantasticJob,
  FantasticJobsProvider,
  fantasticArrangement,
  fantasticReach,
  fantasticSeniority,
  mergeEndpoints,
} from './fantastic-jobs.provider';
import { REGION_COUNTRY_CODES } from '../../countries/regions';
import { JobProviderError } from '../../errors/job-errors';

// Mock axios: the real Fantastic.jobs API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

type RawJob = Record<string, unknown>;

/**
 * Real `title=developer&location=Argentina&time_frame=7d&limit=25`
 * responses (2026-10-09), reduced to the fields the provider reads.
 */
function fixture(name: string): RawJob[] {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as RawJob[];
}
const ATS = fixture('fantastic-active-ats-developer-ar');
const JB = fixture('fantastic-active-jb-developer-ar');

const KEY = 'test-key-not-real';

function rawJob(jobs: RawJob[], id: number): RawJob {
  const found = jobs.find((raw) => raw.id === id);
  if (!found) {
    throw new Error(`No job ${id} in the sample`);
  }
  return found;
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: {
    status?: number;
    code?: string;
    headers?: Record<string, string>;
  } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    code: options.code,
    response:
      options.status === undefined
        ? undefined
        : { status: options.status, headers: options.headers ?? {} },
  });
}

/** Settles a promise while fake timers drive the retry delay. */
async function settleWithTimers(promise: Promise<unknown>): Promise<unknown> {
  const settled = promise.catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  return settled;
}

describe('FantasticJobsProvider', () => {
  let provider: FantasticJobsProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  /** Answers each endpoint with its jobs. */
  function answer(ats: unknown, jb: unknown): void {
    mockGet.mockImplementation((path: string) =>
      Promise.resolve({ data: path === FANTASTIC_ATS_PATH ? ats : jb }),
    );
  }

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.FANTASTICJOBS_API_KEY = KEY;
    delete process.env.FANTASTIC_JOBS_API_BASE_URL;
    delete process.env.FANTASTIC_QUERY_TTL_MS;
    delete process.env.FANTASTIC_JOBS_LIMIT;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.FANTASTIC_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new FantasticJobsProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('configuration', () => {
    it('credits nobody, is not syndicated and stays off the public board', () => {
      expect(provider.source).toBe('fantastic');
      expect(provider).not.toHaveProperty('attributionName');
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.publicBoard).toBe(false);
      expect(provider.metered).toBe(true);
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('calls the API with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://data.fantastic.jobs',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('reads the base URL from FANTASTIC_JOBS_API_BASE_URL', () => {
      process.env.FANTASTIC_JOBS_API_BASE_URL = 'http://localhost:4012';
      new FantasticJobsProvider();

      expect(axios.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ baseURL: 'http://localhost:4012' }),
      );
    });

    it('keeps query-log entries 6 hours unless FANTASTIC_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_FANTASTIC_QUERY_TTL_MS);
      expect(DEFAULT_FANTASTIC_QUERY_TTL_MS).toBe(6 * 60 * 60 * 1000);

      process.env.FANTASTIC_QUERY_TTL_MS = '60000';
      expect(new FantasticJobsProvider().queryLogTtlMs).toBe(60000);

      for (const invalid of ['0', '-5', 'soon']) {
        process.env.FANTASTIC_QUERY_TTL_MS = invalid;
        expect(new FantasticJobsProvider().queryLogTtlMs).toBe(
          DEFAULT_FANTASTIC_QUERY_TTL_MS,
        );
      }
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('search request', () => {
    it('asks both endpoints for the week of jobs in the Location country', async () => {
      answer([], []);

      await provider.search({
        query: ' software developer ',
        filters: { country: 'AR', remote: true },
      });

      const expected = {
        params: {
          time_frame: '7d',
          title: 'software developer',
          limit: '25',
          description_format: 'text',
          location: 'Argentina',
        },
        signal: undefined,
        headers: { Authorization: `Bearer ${KEY}` },
      };
      expect(mockGet.mock.calls).toEqual([
        [FANTASTIC_ATS_PATH, expected],
        [FANTASTIC_JB_PATH, expected],
      ]);
    });

    it.each([
      ['US', 'United States'],
      ['GB', 'United Kingdom'],
      ['BR', 'Brazil'],
    ])('names %s %s', async (country, location) => {
      answer([], []);

      await provider.search({ query: 'react', filters: { country } });

      expect(mockGet).toHaveBeenCalledWith(
        FANTASTIC_ATS_PATH,
        expect.objectContaining({
          params: expect.objectContaining({ location }),
        }),
      );
    });

    it.each([undefined, 'ar', 'ZZ'])(
      'sends no location without a valid country (%p)',
      async (country) => {
        answer([], []);

        await provider.search({ query: 'react', filters: { country } });

        const [[, config]] = mockGet.mock.calls as Array<
          [string, { params: Record<string, string> }]
        >;
        expect(config.params).not.toHaveProperty('location');
      },
    );

    it('reads the per-endpoint limit from FANTASTIC_JOBS_LIMIT (1 to 1000)', async () => {
      answer([], []);
      for (const [raw, limit] of [
        ['100', '100'],
        ['1000', '1000'],
        ['0', String(DEFAULT_FANTASTIC_JOBS_LIMIT)],
        ['5000', String(DEFAULT_FANTASTIC_JOBS_LIMIT)],
        ['many', String(DEFAULT_FANTASTIC_JOBS_LIMIT)],
      ]) {
        process.env.FANTASTIC_JOBS_LIMIT = raw;
        mockGet.mockClear();

        await new FantasticJobsProvider().search({ query: 'react' });

        expect(mockGet).toHaveBeenCalledWith(
          FANTASTIC_ATS_PATH,
          expect.objectContaining({
            params: expect.objectContaining({ limit }),
          }),
        );
      }
    });

    it('fails as not_configured without a key, without a request', async () => {
      delete process.env.FANTASTICJOBS_API_KEY;
      const unconfigured = new FantasticJobsProvider();

      const error = await unconfigured
        .search({ query: 'react' })
        .catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('not_configured');
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('mapping the saved real responses', () => {
    async function mapSamples() {
      answer(ATS, JB);
      const listings = await provider.search({
        query: 'developer',
        filters: { country: 'AR' },
      });
      return {
        listings,
        byId: new Map(listings.map((listing) => [listing.id, listing])),
      };
    }

    it('maps every job, career sites first', async () => {
      const { listings } = await mapSamples();

      expect(listings).toHaveLength(ATS.length + JB.length);
      expect(listings.map((listing) => listing.id)).toEqual(
        [...ATS, ...JB].map((raw) => String(raw.id)),
      );
      expect(listings.every((listing) => listing.source === 'fantastic')).toBe(
        true,
      );
    });

    it('maps a remote job open to its country', async () => {
      const { byId } = await mapSamples();

      expect(byId.get('2404831808')).toEqual({
        id: '2404831808',
        title: 'Developer / Network Administrator',
        company: 'Accenture',
        description: 'No description available.',
        url: rawJob(ATS, 2404831808).url,
        location: 'Remote: Argentina',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['AR'],
        employmentType: 'FULLTIME',
        salaryMin: undefined,
        salaryMax: undefined,
        salaryCurrency: undefined,
        postedDate: new Date('2026-10-08T00:00:00Z'),
        expiresAt: undefined,
        seniority: 'mid',
        minYearsExperience: 2,
        source: 'fantastic',
      });
    });

    it('takes remote eligibility from the remote location, never the office', async () => {
      const { byId } = await mapSamples();

      // Office in Buenos Aires, remote from Malaga, Spain.
      expect(byId.get('2404154170')).toMatchObject({
        isRemote: true,
        locationRestrictions: ['ES'],
        location: 'Remote: Spain',
      });
      expect(byId.get('2404154170')).not.toHaveProperty('country');
      expect(byId.get('2400132870')).toMatchObject({
        locationRestrictions: ['AR', 'UY'],
        location: 'Remote: Argentina, Uruguay',
      });
      // Only "Latin America" is given (no derived entry).
      expect(byId.get('2400715478')).toMatchObject({
        remoteScope: 'restricted',
        location: 'Remote: Latin America',
        salaryMin: undefined,
        salaryMax: 2400 * 12,
        salaryCurrency: 'USD',
      });
      expect(byId.get('2400715478')?.locationRestrictions).toEqual(
        REGION_COUNTRY_CODES.latam,
      );
      // A time zone says nothing about countries.
      expect(byId.get('2406217228')).toMatchObject({
        isRemote: true,
        remoteScope: 'unknown',
        locationRestrictions: [],
        location: 'Remote',
      });
    });

    it('maps on-site and hybrid jobs with their office country', async () => {
      const { byId } = await mapSamples();

      expect(byId.get('2402571193')).toMatchObject({
        isRemote: false,
        location: 'Córdoba, Cordoba, Argentina +1',
        country: 'AR',
        seniority: 'senior',
        minYearsExperience: 5,
      });
      expect(byId.get('2402571193')).not.toHaveProperty('remoteScope');
      expect(byId.get('2401987576')).toMatchObject({
        isRemote: false,
        location: 'Hybrid: Buenos Aires, Argentina',
        country: 'AR',
      });
      expect(byId.get('2406231436')).toMatchObject({
        isRemote: false,
        location: 'Hybrid: Resistencia, Chaco, Argentina',
        salaryMin: 40000,
        salaryMax: 60000,
        salaryCurrency: 'EUR',
        seniority: 'senior',
        minYearsExperience: 5,
        postedDate: new Date('2026-10-09T12:31:13Z'),
        expiresAt: new Date('2026-11-08T12:31:13Z'),
      });
    });

    it('maps the live smoke responses, text descriptions included', async () => {
      // Real `title=software developer&location=Argentina` responses with
      // `description_format=text`, recorded during the live smoke.
      answer(
        fixture('fantastic-active-ats-software-developer-ar'),
        fixture('fantastic-active-jb-software-developer-ar'),
      );

      const listings = await provider.search({
        query: 'software developer',
        filters: { country: 'AR' },
      });

      expect(listings.map((listing) => [listing.id, listing.location])).toEqual(
        [
          ['2397990758', 'Hybrid: Buenos Aires, Argentina'],
          ['2404677833', 'Remote: Argentina'],
          ['2404676977', 'Remote: Argentina'],
        ],
      );
      expect(listings[0]).toMatchObject({
        company: 'Despegar',
        isRemote: false,
        country: 'AR',
        seniority: 'mid',
        minYearsExperience: 2,
      });
      for (const listing of listings) {
        expect(listing.description.length).toBeGreaterThan(1000);
      }
      expect(listings[0].description).toMatch(/^Somos Despegar/);
    });

    it('maps job-board details', async () => {
      const { byId } = await mapSamples();

      // "Sin experiencia" (entry level) does not override 2-5 years.
      expect(byId.get('2405189477')).toMatchObject({
        seniority: 'mid',
        minYearsExperience: 2,
      });
      // ["CONTRACTOR", "FULL_TIME"]: the first known type.
      expect(byId.get('2405189297')?.employmentType).toBe('CONTRACTOR');
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: RawJob) {
      answer([{ ...rawJob(ATS, 2404831808), ...overrides }], []);
      const [listing] = await provider.search({ query: 'q' });
      return listing;
    }

    it('keeps the text description, else converts the HTML one, capped', async () => {
      expect(
        (await mapOne({ description_text: '  Build APIs.\n- Go  ' }))
          .description,
      ).toBe('Build APIs.\n- Go');
      expect(
        (
          await mapOne({
            description_html: '<p>Build <b>APIs</b>.</p><ul><li>Go</li></ul>',
          })
        ).description,
      ).toBe('Build APIs.\n\n- Go');
      const long = await mapOne({ description_text: 'word '.repeat(5000) });
      expect(long.description).toHaveLength(FANTASTIC_MAX_DESCRIPTION_LENGTH);
      expect(long.description.endsWith('…')).toBe(true);
    });

    it.each([
      ['YEAR', 1, 'year'],
      ['MONTH', 12, 'month'],
      ['WEEK', 52, 'week'],
      ['DAY', 260, 'day'],
      ['HOUR', 2080, 'hour'],
    ])(
      'annualizes a salary per %s, posted per %s',
      async (unit, multiplier, posted) => {
        const listing = await mapOne({
          ai_salary_min_value: 25,
          ai_salary_max_value: 30.5,
          ai_salary_unit_text: unit,
          ai_salary_currency: 'USD',
        });

        expect(listing.salaryMin).toBe(Math.round(25 * multiplier));
        expect(listing.salaryMax).toBe(Math.round(30.5 * multiplier));
        expect(listing.salaryCurrency).toBe('USD');
        expect(listing.salaryPeriod).toBe(posted);
      },
    );

    it('uses a single salary value for both ends and drops unknown units', async () => {
      expect(
        await mapOne({ ai_salary_value: 3000, ai_salary_unit_text: 'MONTH' }),
      ).toMatchObject({ salaryMin: 36000, salaryMax: 36000 });
      expect(
        await mapOne({
          ai_salary_min_value: 3000,
          ai_salary_unit_text: 'PROJECT',
        }),
      ).toMatchObject({ salaryMin: undefined, salaryMax: undefined });
    });

    it.each([
      [['FULL_TIME'], undefined, 'FULLTIME'],
      [['PART_TIME'], undefined, 'PARTTIME'],
      [['CONTRACTOR'], undefined, 'CONTRACTOR'],
      [['TEMPORARY'], undefined, 'CONTRACTOR'],
      [['INTERN'], undefined, 'INTERN'],
      [['VOLUNTEER', 'OTHER'], undefined, undefined],
      [null, ['Full time'], 'FULLTIME'],
      [null, ['Contract'], 'CONTRACTOR'],
      [[], ['Internship'], 'INTERN'],
      [null, null, undefined],
    ])(
      'maps ai_employment_type %p and employment_type %p to %p',
      async (aiType, type, expected) => {
        expect(
          (
            await mapOne({
              ai_employment_type: aiType,
              employment_type: type,
            })
          ).employmentType,
        ).toBe(expected);
      },
    );

    it('reads dates without an offset as UTC and with one as is', async () => {
      expect(
        await mapOne({
          date_posted: '2026-10-08T13:42:19.532',
          date_valid_through: '2026-11-08T10:00:00-03:00',
        }),
      ).toMatchObject({
        postedDate: new Date('2026-10-08T13:42:19.532Z'),
        expiresAt: new Date('2026-11-08T13:00:00Z'),
      });
      const invalid = await mapOne({
        date_posted: 'soon',
        date_valid_through: '',
      });
      expect(Number.isNaN(invalid.postedDate.getTime())).toBe(true);
      expect(invalid.expiresAt).toBeUndefined();
    });

    it('leaves a job without a work arrangement to the posting rules', async () => {
      const listing = await mapOne({ ai_work_arrangement: null });

      expect(listing).not.toHaveProperty('isRemote');
      expect(listing).toMatchObject({
        location: 'Buenos Aires, Argentina',
        country: 'AR',
      });
    });

    it('skips jobs without an id or an http(s) URL', async () => {
      const base = rawJob(ATS, 2404831808);
      answer(
        [
          { ...base, id: null, url: 'https://example.com/1' },
          { ...base, id: 7, url: 'javascript:alert(1)' },
          { ...base, id: 8, url: undefined },
          null,
          'not a job',
          { ...base, id: '9', url: 'https://example.com/9' },
        ],
        [],
      );

      const listings = await provider.search({ query: 'q' });

      expect(listings.map((listing) => listing.id)).toEqual(['9']);
    });
  });

  describe('errors', () => {
    it('throws invalid_response when a response is not a list', async () => {
      answer([], { jobs: [] });

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
    });

    it.each([401, 403])(
      'fails fast as not_configured on HTTP %s, never logging the key',
      async (status) => {
        mockGet.mockRejectedValue(axiosError('Unauthorized', { status }));

        const error = await provider.search({ query: 'q' }).catch((e) => e);

        expect((error as JobProviderError).kind).toBe('not_configured');
        expect((error as JobProviderError).status).toBe(status);
        expect((error as Error).message).not.toContain(KEY);
        expect(JSON.stringify(mockWarn.mock.calls)).not.toContain(KEY);
        expect(mockGet).toHaveBeenCalledTimes(2);
      },
    );

    it('fails the whole search when one endpoint fails', async () => {
      mockGet.mockImplementation((path: string) =>
        path === FANTASTIC_JB_PATH
          ? Promise.reject(axiosError('Bad Request', { status: 400 }))
          : Promise.resolve({ data: ATS }),
      );

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect((error as JobProviderError).status).toBe(400);
    });

    it('retries a 5xx once, one second later', async () => {
      jest.useFakeTimers();
      let atsCalls = 0;
      mockGet.mockImplementation((path: string) => {
        if (path === FANTASTIC_ATS_PATH && atsCalls++ === 0) {
          return Promise.reject(axiosError('Gateway', { status: 504 }));
        }
        return Promise.resolve({ data: [] });
      });

      const pending = provider.search({ query: 'q' });
      await jest.advanceTimersByTimeAsync(999);
      expect(atsCalls).toBe(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toEqual([]);
      expect(atsCalls).toBe(2);
    });

    it('reports a request timeout as timeout after its retry', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('timeout', { code: 'ECONNABORTED' }),
      );

      const error = await settleWithTimers(provider.search({ query: 'q' }));

      expect((error as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(4);
    });

    it('pauses every request after a 429 for its Retry-After', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValueOnce(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '45' },
        }),
      );
      mockGet.mockResolvedValue({ data: [] });

      const first = await provider.search({ query: 'one' }).catch((e) => e);
      expect((first as JobProviderError).kind).toBe('rate_limited');
      const callsAfterFirst = mockGet.mock.calls.length;

      const refused = await provider
        .search({ query: 'two' }, { deadline: Date.now() + 10_000 })
        .catch((e: unknown) => e);
      expect((refused as JobProviderError).kind).toBe('rate_limited');
      expect(mockGet).toHaveBeenCalledTimes(callsAfterFirst);

      const patient = provider.search({ query: 'three' });
      await jest.advanceTimersByTimeAsync(44_999);
      expect(mockGet).toHaveBeenCalledTimes(callsAfterFirst);
      await jest.advanceTimersByTimeAsync(1);
      // The second endpoint's turn comes 1 ms later: a timer set during a
      // fake-timer tick waits at least 1 ms.
      await jest.advanceTimersByTimeAsync(1);
      await expect(patient).resolves.toEqual([]);
      expect(mockGet).toHaveBeenCalledTimes(callsAfterFirst + 2);
    });
  });

  describe('request spacing', () => {
    it('starts the two endpoint requests half a second apart by default', async () => {
      jest.useFakeTimers();
      delete process.env.FANTASTIC_MIN_INTERVAL_MS;
      const spaced = new FantasticJobsProvider();
      answer([], []);

      const pending = spaced.search({ query: 'q' });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(499);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await pending;
    });
  });
});

describe('mergeEndpoints', () => {
  const job = (overrides: FantasticJob): FantasticJob => ({
    id: 1,
    url: 'https://jobs.example/1',
    organization: 'Acme',
    title: 'React Developer',
    ...overrides,
  });

  it('keeps career-site jobs first and drops a job seen twice', () => {
    const merged = mergeEndpoints(
      [job({ id: 1 }), job({ id: 2, url: 'https://jobs.example/2' })],
      [
        job({ id: 3, url: 'https://jobs.example/1' }),
        job({ id: 2, url: 'https://board.example/2' }),
        job({ id: 4, url: 'https://board.example/4' }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual([1, 2, 4]);
  });

  it('drops a job-board copy flagged ats_duplicate when its career-site posting is present', () => {
    const merged = mergeEndpoints(
      [job({ id: 1, organization: 'ACME', title: 'React  Developer!' })],
      [
        job({ id: 2, url: 'https://board.example/2', ats_duplicate: true }),
        job({
          id: 3,
          url: 'https://board.example/3',
          title: 'Go Developer',
          ats_duplicate: true,
        }),
        job({ id: 4, url: 'https://board.example/4', ats_duplicate: false }),
        job({ id: 5, url: 'https://board.example/5', ats_duplicate: null }),
      ],
    );

    expect(merged.map((item) => item.id)).toEqual([1, 3, 4, 5]);
  });
});

describe('fantasticArrangement', () => {
  it.each([
    ['Remote Solely', undefined, 'remote'],
    ['Remote OK', undefined, 'remote'],
    ['Hybrid', undefined, 'hybrid'],
    ['On-site', 'TELECOMMUTE', 'onsite'],
    [null, 'TELECOMMUTE', 'remote'],
    [null, null, undefined],
    ['Sometimes', null, undefined],
  ])('reads %p (location type %p) as %p', (arrangement, type, expected) => {
    expect(
      fantasticArrangement({
        ai_work_arrangement: arrangement,
        location_type: type,
      }),
    ).toBe(expected);
  });
});

describe('fantasticReach', () => {
  it.each([
    [['Argentina'], null, 'restricted', 'Remote: Argentina', ['AR']],
    [
      ['Rosario, Santa Fe, Argentina', 'Montevideo, Montevideo, Uruguay'],
      null,
      'restricted',
      'Remote: Argentina, Uruguay',
      ['AR', 'UY'],
    ],
    [
      ['Chile', 'Peru', 'Argentina', 'Brazil'],
      null,
      'restricted',
      'Remote: Argentina, Brazil +2',
      ['AR', 'BR', 'CL', 'PE'],
    ],
    [null, ['Mendoza, Argentina'], 'restricted', 'Remote: Argentina', ['AR']],
    [['Worldwide'], null, 'worldwide', 'Remote, worldwide', []],
    [null, ['Anywhere in the world'], 'worldwide', 'Remote, worldwide', []],
    [['Global'], null, 'worldwide', 'Remote, worldwide', []],
    [
      null,
      ['Anywhere in Latin America'],
      'restricted',
      'Remote: Latin America',
      null,
    ],
    [
      null,
      ['Anywhere in the US'],
      'restricted',
      'Remote: United States',
      ['US'],
    ],
    [['Global in Spain'], null, 'restricted', 'Remote: Spain', ['ES']],
    [null, ['CET time zone'], 'unknown', 'Remote', []],
    [null, null, 'unknown', 'Remote', []],
    [['Atlantis'], null, 'unknown', 'Remote', []],
  ])(
    'reads derived %p and raw %p as %s, "%s"',
    (derived, raw, scope, location, codes) => {
      const reach = fantasticReach({
        ai_remote_location_derived: derived,
        ai_remote_location: raw,
      });

      expect(reach).toMatchObject({ remoteScope: scope, location });
      // null: a whole region, checked by its size.
      if (codes === null) {
        expect(reach.locationRestrictions.length).toBeGreaterThan(40);
      } else {
        expect(reach.locationRestrictions).toEqual(codes);
      }
    },
  );

  it('expands a region and names it first', () => {
    const reach = fantasticReach({
      ai_remote_location: ['Latin America', 'Madrid, Spain'],
    });

    expect(reach.location).toBe('Remote: Latin America, Spain');
    expect(reach.locationRestrictions).toEqual(
      [...REGION_COUNTRY_CODES.latam, 'ES'].sort(),
    );
  });
});

describe('fantasticSeniority', () => {
  it.each([
    ['0-2', undefined, { seniority: 'entry', minYears: 0 }],
    ['2-5', undefined, { seniority: 'mid', minYears: 2 }],
    ['5-10', undefined, { seniority: 'senior', minYears: 5 }],
    ['10+', undefined, { seniority: 'lead', minYears: 10 }],
    ['2-5', 'Mid-Senior level', { seniority: 'mid', minYears: 2 }],
    ['2-5', 'Sin experiencia', { seniority: 'mid', minYears: 2 }],
    ['0-2', 'Internship', { seniority: 'intern', minYears: 0 }],
    ['0-2', 'Prácticas', { seniority: 'intern', minYears: 0 }],
    ['10+', 'Director', { seniority: 'director', minYears: 10 }],
    ['5-10', 'Ejecutivo', { seniority: 'director', minYears: 5 }],
    [undefined, 'Entry level', { seniority: 'entry' }],
    [undefined, 'Sin experiencia', { seniority: 'entry' }],
    [undefined, 'Intermedio', {}],
    [undefined, undefined, {}],
    ['3-4', undefined, {}],
  ])('maps level %p and board label %p', (level, label, expected) => {
    expect(
      fantasticSeniority({ ai_experience_level: level, seniority: label }),
    ).toEqual(expected);
  });
});
