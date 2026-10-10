import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEFAULT_JOBICY_QUERY_TTL_MS,
  JOBICY_LOCATIONS,
  JOBICY_MAX_DESCRIPTION_LENGTH,
  JOBICY_RESPONSE_REUSE_MS,
  JOBICY_SHARED_REQUEST_TIMEOUT_MS,
  JobicyProvider,
  jobicyGeoSlug,
  jobicyPubDate,
  jobicyReach,
  jobicySeniority,
} from './jobicy.provider';
import { DeduplicationService } from './deduplication.service';
import { HimalayasProvider } from './himalayas.provider';
import { countryCodeFromName } from '../countries/countries.util';
import { REGION_COUNTRY_CODES, regionCountryCodes } from '../countries/regions';
import { JobProviderError } from '../errors/job-errors';

// Mock axios: the real Jobicy API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

type RawJob = Record<string, unknown>;

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as T;
}

/** Real `GET /api/v2/remote-jobs?count=50&geo=argentina&tag=developer`. */
const ARGENTINA_DEVELOPER = fixture<{ jobs: RawJob[] }>(
  'jobicy-argentina-developer',
);
/** Real `GET /api/v2/remote-jobs?count=50&geo=latam&tag=developer`. */
const LATAM_DEVELOPER = fixture<{ jobs: RawJob[] }>('jobicy-latam-developer');
/** Real `GET /api/v2/remote-jobs?get=locations`. */
const LOCATIONS = fixture<{
  locations: Array<{ geoName: string; geoSlug: string }>;
}>('jobicy-locations');
/** One job of the real `geo=argentina` response, also listed on Himalayas. */
const ENUMERATE_JOB = fixture<RawJob>('jobicy-job-enumerate');
/** Real Himalayas `country=AR&exclude_worldwide=true` response. */
const HIMALAYAS_RESTRICTED = fixture<{ jobs: RawJob[] }>(
  'himalayas-search-ar-exclude-worldwide',
);

function rawJob(id: number): RawJob {
  const found = ARGENTINA_DEVELOPER.jobs.find((raw) => raw.id === id);
  if (!found) {
    throw new Error(`No job ${id} in the sample`);
  }
  return found;
}

/** One job based on a real one (Phantom, yearly salary), with overrides. */
function job(overrides: RawJob = {}): RawJob {
  return { ...rawJob(152539), ...overrides };
}

function response(jobs: unknown[]) {
  return { data: { jobCount: jobs.length, jobs } };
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

describe('JobicyProvider', () => {
  let provider: JobicyProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.JOBICY_API_BASE_URL;
    delete process.env.JOBICY_QUERY_TTL_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.JOBICY_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new JobicyProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('configuration', () => {
    it('exposes its source, attribution and syndication terms', () => {
      expect(provider.source).toBe('jobicy');
      expect(provider.attributionName).toBe('Jobicy');
      expect(provider.syndicationAllowed).toBe(false);
    });

    it('supports the country search filter only (every job is remote)', () => {
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('calls the public API with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://jobicy.com',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('reads the base URL from JOBICY_API_BASE_URL', () => {
      process.env.JOBICY_API_BASE_URL = 'http://localhost:4011';
      new JobicyProvider();

      expect(axios.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ baseURL: 'http://localhost:4011' }),
      );
    });

    it('keeps query-log entries 3 hours unless JOBICY_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_JOBICY_QUERY_TTL_MS);
      expect(DEFAULT_JOBICY_QUERY_TTL_MS).toBe(3 * 60 * 60 * 1000);

      process.env.JOBICY_QUERY_TTL_MS = '60000';
      expect(new JobicyProvider().queryLogTtlMs).toBe(60000);

      for (const invalid of ['0', '-5', 'soon']) {
        process.env.JOBICY_QUERY_TTL_MS = invalid;
        expect(new JobicyProvider().queryLogTtlMs).toBe(
          DEFAULT_JOBICY_QUERY_TTL_MS,
        );
      }
    });

    it('has no single-job endpoint', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('search request', () => {
    it('asks for 50 jobs with the query as tag and the country slug as geo', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({
        query: 'software developer',
        filters: { country: 'AR', remote: true },
      });

      expect(mockGet).toHaveBeenCalledWith('/api/v2/remote-jobs', {
        params: { count: '100', tag: 'software developer', geo: 'argentina' },
        signal: expect.any(AbortSignal),
      });
    });

    it.each([
      ['US', 'usa'],
      ['GB', 'uk'],
      ['AE', 'united-arab-emirates'],
      ['TR', 'turkiye'],
      ['KR', 'south-korea'],
      ['HK', 'hong-kong'],
      ['CZ', 'czechia'],
      ['BR', 'brazil'],
    ])('searches %s on its own location %s', async (country, geo) => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({ query: 'react', filters: { country } });

      expect(mockGet).toHaveBeenCalledWith('/api/v2/remote-jobs', {
        params: { count: '100', tag: 'react', geo },
        signal: expect.any(AbortSignal),
      });
    });

    it.each([
      ['UY', 'latam'],
      ['CL', 'latam'],
      ['IS', 'europe'],
      ['SA', 'emea'],
      ['NG', 'emea'],
      ['IN', 'apac'],
    ])(
      'searches %s, which has no location, on its region %s',
      async (country, geo) => {
        mockGet.mockResolvedValueOnce(response([]));

        await provider.search({ query: 'react', filters: { country } });

        expect(mockGet).toHaveBeenCalledWith('/api/v2/remote-jobs', {
          params: { count: '100', tag: 'react', geo },
          signal: expect.any(AbortSignal),
        });
      },
    );

    it.each(['GL', 'BM', 'PM', 'AQ'])(
      'makes no request for %s, which neither a location nor a region covers',
      async (country) => {
        await expect(
          provider.search({ query: 'react', filters: { country } }),
        ).resolves.toEqual([]);

        expect(mockGet).not.toHaveBeenCalled();
      },
    );

    it.each([undefined, 'ar', 'Argentina', 'ZZ'])(
      'sends no geo without a valid country (%p), as on the public board',
      async (country) => {
        mockGet.mockResolvedValueOnce(response([]));

        await provider.search({ query: 'react', filters: { country } });

        expect(mockGet).toHaveBeenCalledWith('/api/v2/remote-jobs', {
          params: { count: '100', tag: 'react' },
          signal: expect.any(AbortSignal),
        });
      },
    );

    it('sends no tag for a blank query', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({ query: '  ' });

      expect(mockGet).toHaveBeenCalledWith('/api/v2/remote-jobs', {
        params: { count: '100' },
        signal: expect.any(AbortSignal),
      });
    });
  });

  describe('bundled locations', () => {
    it('equal the live location list', () => {
      expect(JOBICY_LOCATIONS).toEqual(
        LOCATIONS.locations.map(({ geoName, geoSlug }) => [geoName, geoSlug]),
      );
    });

    it('are Anywhere, four regions and countries that all map to a code', () => {
      const regions = JOBICY_LOCATIONS.filter(([name]) =>
        regionCountryCodes(name),
      );
      const countries = JOBICY_LOCATIONS.filter(
        ([name]) => name !== 'Anywhere' && !regionCountryCodes(name),
      );

      expect(regions.map(([, slug]) => slug).sort()).toEqual([
        'apac',
        'emea',
        'europe',
        'latam',
      ]);
      expect(countries).toHaveLength(JOBICY_LOCATIONS.length - 5);
      for (const [name, slug] of countries) {
        const code = countryCodeFromName(name);
        expect([name, code]).toEqual([name, expect.any(String)]);
        expect(jobicyGeoSlug(code as string)).toBe(slug);
      }
    });
  });

  describe('mapping the saved real response', () => {
    // A query without a significant word keeps every job of the sample.
    async function mapSample() {
      mockGet.mockResolvedValueOnce({ data: ARGENTINA_DEVELOPER });
      const listings = await provider.search({ query: '' });
      return new Map(listings.map((listing) => [listing.id, listing]));
    }

    it('maps every job', async () => {
      const byId = await mapSample();
      const listings = [...byId.values()];

      expect(listings).toHaveLength(26);
      expect(listings).toHaveLength(ARGENTINA_DEVELOPER.jobs.length);
      expect(listings.every((listing) => /^\d+$/.test(listing.id))).toBe(true);
      expect(
        listings.every(
          (listing) =>
            listing.source === 'jobicy' &&
            listing.isRemote === true &&
            listing.url.startsWith('https://jobicy.com/jobs/'),
        ),
      ).toBe(true);
    });

    it('maps a job open to regions and countries', async () => {
      const phantom = (await mapSample()).get('152539');

      expect(phantom).toMatchObject({
        id: '152539',
        title: 'Senior Software Engineer, Frontend',
        company: 'Phantom',
        url: 'https://jobicy.com/jobs/152539-senior-software-engineer-frontend',
        location: 'Remote: LATAM, Canada, Europe, USA',
        isRemote: true,
        employmentType: 'FULLTIME',
        salaryMin: 180000,
        salaryMax: 220000,
        salaryCurrency: 'USD',
        postedDate: new Date('2026-10-05T04:48:54Z'),
        remoteScope: 'restricted',
        seniority: 'senior',
      });
      expect(phantom?.locationRestrictions).toHaveLength(
        REGION_COUNTRY_CODES.latam.length +
          REGION_COUNTRY_CODES.europe.length +
          2,
      );
      expect(phantom?.locationRestrictions).toEqual(
        expect.arrayContaining(['AR', 'BR', 'MX', 'CA', 'US', 'DE', 'GB']),
      );
      expect(phantom?.expiresAt).toBeUndefined();
      expect(phantom?.timezoneRestrictions).toBeUndefined();
    });

    it('keeps the region words in the location line', async () => {
      const byId = await mapSample();

      expect(byId.get('152807')).toMatchObject({
        location: 'Remote: LATAM, Canada, USA',
        seniority: undefined,
      });
      expect(byId.get('154542')?.location).toBe('Remote: LATAM, UK, USA');
      expect(byId.get('154542')?.locationRestrictions).toEqual(
        expect.arrayContaining(['AR', 'GB', 'US']),
      );
      expect(byId.get('154542')?.locationRestrictions).not.toContain('DE');
      expect(byId.get('149941')).toMatchObject({
        location: 'Remote: APAC, EMEA, LATAM, Canada, USA',
        seniority: 'entry',
      });
    });

    it('maps worldwide jobs, monthly pay and contracts', async () => {
      const byId = await mapSample();

      expect(byId.get('154682')).toMatchObject({
        location: 'Remote, worldwide',
        remoteScope: 'worldwide',
        locationRestrictions: [],
        salaryMin: 140000,
        salaryMax: 165000,
      });
      expect(byId.get('154792')).toMatchObject({
        title: '1155 - General Manager (Hospitality)',
        employmentType: 'CONTRACTOR',
        salaryMin: 54000,
        salaryMax: 69600,
        salaryCurrency: 'USD',
        seniority: 'director',
        location: 'Remote: LATAM',
      });
      expect(byId.get('148814')?.seniority).toBe('mid');
    });

    it('turns the HTML description into plain text', async () => {
      const listings = [...(await mapSample()).values()];

      for (const listing of listings) {
        expect(listing.description).not.toMatch(/<[a-z/][^>]*>/i);
        expect(listing.description).not.toMatch(/&(amp|nbsp|lt|gt|#\d+);/);
        expect(listing.description.length).toBeGreaterThan(100);
        expect(listing.description.length).toBeLessThanOrEqual(
          JOBICY_MAX_DESCRIPTION_LENGTH,
        );
      }
      expect(listings[0].description).toMatch(/\n- /);
    });
  });

  describe('relevance guard', () => {
    // The rules themselves are tested in title-relevance.util.spec.ts.
    it('keeps the developer roles of the saved "developer" response', async () => {
      mockGet.mockResolvedValueOnce({ data: ARGENTINA_DEVELOPER });

      const listings = await provider.search({
        query: 'developer',
        filters: { country: 'AR' },
      });

      expect(listings.map((listing) => listing.id)).toEqual([
        '152807',
        '154737',
        '154682',
        '152602',
        '154594',
        '154563',
        '154542',
        '152539',
        '154501',
        '152452',
        '150052',
        '149969',
      ]);
      const titles = listings.map((listing) => listing.title);
      expect(titles).not.toContain('Marketing Manager');
      expect(titles).not.toContain('Engineering Manager');
      expect(
        ARGENTINA_DEVELOPER.jobs.some(
          (raw) => raw.jobTitle === 'Marketing Manager',
        ),
      ).toBe(true);
    });

    it('requires a specific query word when the query has one', async () => {
      mockGet.mockResolvedValueOnce({ data: ARGENTINA_DEVELOPER });

      const listings = await provider.search({ query: 'devops engineer' });

      expect(listings.map((listing) => listing.title)).toEqual([
        '1149 - Senior DevOps Engineer',
        'Senior DevOps Engineer, Observability',
      ]);
    });

    it('reads "software developer" as any developer role', async () => {
      mockGet.mockResolvedValueOnce({ data: ARGENTINA_DEVELOPER });

      const listings = await provider.search({ query: 'software developer' });

      expect(listings.map((listing) => listing.title)).toContain(
        'RevTech Senior Salesforce Developer - LATAM',
      );
      expect(listings).toHaveLength(12);
    });
  });

  describe('Location country', () => {
    const notOpenToChile = ['150290', '154688', '154483'];

    it('drops the jobs of a region search not open to the country', async () => {
      mockGet.mockResolvedValueOnce({ data: LATAM_DEVELOPER });

      // No query word: only the country filter drops jobs.
      const listings = await provider.search({
        query: '',
        filters: { country: 'CL' },
      });

      expect(mockGet).toHaveBeenCalledWith('/api/v2/remote-jobs', {
        params: { count: '100', geo: 'latam' },
        signal: expect.any(AbortSignal),
      });
      expect(listings).toHaveLength(LATAM_DEVELOPER.jobs.length - 3);
      // Mexico, Brazil, and "Brazil, Canada, Europe, USA" in the response.
      for (const id of notOpenToChile) {
        expect(LATAM_DEVELOPER.jobs.some((raw) => String(raw.id) === id)).toBe(
          true,
        );
      }
      const ids = listings.map((listing) => listing.id);
      expect(ids.some((id) => notOpenToChile.includes(id))).toBe(false);
      for (const listing of listings) {
        expect(
          listing.remoteScope === 'worldwide' ||
            listing.locationRestrictions?.includes('CL'),
        ).toBe(true);
      }
    });

    it('keeps them for a country they are open to', async () => {
      mockGet.mockResolvedValue({ data: LATAM_DEVELOPER });

      const brazil = await provider.search({
        query: 'product manager',
        filters: { country: 'BR' },
      });

      expect(brazil.map((listing) => listing.id)).toContain('154688');
    });
  });

  describe('canSearch', () => {
    it.each([
      [undefined, true],
      ['AR', true],
      ['UY', true],
      ['GL', false],
      ['AQ', false],
    ])('for country %p is %p', (country, expected) => {
      expect(
        provider.canSearch(
          { query: 'react', filters: { country } },
          { hasClient: false },
        ),
      ).toBe(expected);
    });
  });

  describe('response reuse', () => {
    it('makes one request for Locations sharing a region slug, filtered per country', async () => {
      let resolve!: (value: unknown) => void;
      mockGet.mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      );

      const chile = provider.search({
        query: 'developer',
        filters: { country: 'CL' },
      });
      const peru = provider.search({
        query: 'Developer ',
        filters: { country: 'PE' },
      });
      resolve({ data: LATAM_DEVELOPER });
      const [forChile, forPeru] = await Promise.all([chile, peru]);
      const forUruguay = await provider.search({
        query: 'developer',
        filters: { country: 'UY' },
      });

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(forChile.length).toBeGreaterThan(0);
      expect(forPeru.map((listing) => listing.id)).toEqual(
        forChile.map((listing) => listing.id),
      );
      expect(forUruguay.map((listing) => listing.id)).toEqual(
        forChile.map((listing) => listing.id),
      );
      // Each caller gets its own listing objects.
      expect(forPeru[0]).not.toBe(forChile[0]);
    });

    it('asks again after the reuse window, for another tag or slug, and after a failure', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(axiosError('Bad Request', { status: 400 }))
        .mockResolvedValue({ data: LATAM_DEVELOPER });

      await expect(
        provider.search({ query: 'developer', filters: { country: 'CL' } }),
      ).rejects.toBeInstanceOf(JobProviderError);
      await provider.search({ query: 'developer', filters: { country: 'CL' } });
      await provider.search({ query: 'developer', filters: { country: 'CL' } });
      expect(mockGet).toHaveBeenCalledTimes(2);

      await provider.search({ query: 'react', filters: { country: 'CL' } });
      await provider.search({ query: 'developer', filters: { country: 'MX' } });
      expect(mockGet).toHaveBeenCalledTimes(4);

      await jest.advanceTimersByTimeAsync(JOBICY_RESPONSE_REUSE_MS - 1);
      await provider.search({ query: 'developer', filters: { country: 'PE' } });
      expect(mockGet).toHaveBeenCalledTimes(4);
      await jest.advanceTimersByTimeAsync(1);
      await provider.search({ query: 'developer', filters: { country: 'PE' } });
      expect(mockGet).toHaveBeenCalledTimes(5);
    });
  });

  describe('field rules', () => {
    // A fresh provider per job: one provider reuses a response per tag.
    async function mapOne(overrides: RawJob) {
      mockGet.mockResolvedValueOnce(response([job(overrides)]));
      const [listing] = await new JobicyProvider().search({
        query: 'engineer',
      });
      return listing;
    }

    it.each([
      [['Full-Time'], 'FULLTIME'],
      [['Part-Time'], 'PARTTIME'],
      [['Contract'], 'CONTRACTOR'],
      [['Internship'], 'INTERN'],
      [['Temporary'], undefined],
      [['Temporary', 'Contract'], 'CONTRACTOR'],
      [['Contract', 'Full-Time'], 'CONTRACTOR'],
      ['Full-Time', 'FULLTIME'],
      [[], undefined],
      [null, undefined],
    ])('maps jobType %p to %p', async (jobType, expected) => {
      expect((await mapOne({ jobType })).employmentType).toBe(expected);
    });

    it.each([
      ['yearly', 1, 'year'],
      ['annual', 1, 'year'],
      ['monthly', 12, 'month'],
      ['weekly', 52, 'week'],
      ['daily', 260, 'day'],
      ['hourly', 2080, 'hour'],
    ])(
      'annualizes a %s salary, posted per %s',
      async (period, multiplier, posted) => {
        const listing = await mapOne({
          salaryMin: 25,
          salaryMax: 30.5,
          salaryPeriod: period,
          salaryCurrency: 'EUR',
        });

        expect(listing.salaryMin).toBe(Math.round(25 * multiplier));
        expect(listing.salaryMax).toBe(Math.round(30.5 * multiplier));
        expect(listing.salaryCurrency).toBe('EUR');
        expect(listing.salaryPeriod).toBe(posted);
      },
    );

    it('drops the amounts of an unknown period and non-numbers', async () => {
      const unknownPeriod = await mapOne({ salaryPeriod: 'per project' });
      const noPeriod = await mapOne({ salaryPeriod: undefined });
      const notANumber = await mapOne({ salaryMin: '5000' });
      const noSalary = await mapOne({
        salaryMin: undefined,
        salaryMax: undefined,
        salaryCurrency: undefined,
        salaryPeriod: undefined,
      });

      expect(unknownPeriod.salaryMin).toBeUndefined();
      expect(unknownPeriod.salaryMax).toBeUndefined();
      expect(noPeriod.salaryMin).toBeUndefined();
      expect(notANumber.salaryMin).toBeUndefined();
      expect(notANumber.salaryMax).toBe(220000);
      expect(noSalary).toMatchObject({
        salaryMin: undefined,
        salaryMax: undefined,
        salaryCurrency: undefined,
      });
    });

    it('leaves the currency out when it is missing', async () => {
      const listing = await mapOne({
        salaryMin: 4,
        salaryMax: 4,
        salaryCurrency: null,
        salaryPeriod: 'hourly',
      });

      expect(listing).toMatchObject({
        salaryMin: 8320,
        salaryMax: 8320,
        salaryCurrency: undefined,
      });
    });

    it('reads pubDate with its UTC offset', async () => {
      expect(
        (await mapOne({ pubDate: '2026-10-09T03:19:14-03:00' })).postedDate,
      ).toEqual(new Date('2026-10-09T06:19:14Z'));
    });

    it('marks a missing pubDate invalid', async () => {
      const listing = await mapOne({ pubDate: null });

      expect(Number.isNaN(listing.postedDate.getTime())).toBe(true);
    });

    it('falls back to the excerpt and to placeholders', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({
            jobTitle: '  ',
            companyName: null,
            jobDescription: '',
            jobExcerpt: 'Short excerpt about the role&hellip;',
          }),
        ]),
      );

      const [listing] = await provider.search({ query: '' });

      expect(listing).toMatchObject({
        title: 'Untitled Position',
        company: 'Unknown Company',
        description: 'Short excerpt about the role…',
      });
    });

    it('caps very long descriptions', async () => {
      const listing = await mapOne({
        jobDescription: `<p>${'word '.repeat(5000)}</p>`,
      });

      expect(listing.description).toHaveLength(JOBICY_MAX_DESCRIPTION_LENGTH);
      expect(listing.description.endsWith('…')).toBe(true);
    });

    it('drops unknown locations and logs each once', async () => {
      mockGet.mockResolvedValue(
        response([job({ jobGeo: 'Atlantis,  Mexico,  Atlantis' })]),
      );

      const [first] = await provider.search({ query: 'engineer' });
      await provider.search({ query: 'engineer' });

      expect(first).toMatchObject({
        location: 'Remote: Mexico',
        locationRestrictions: ['MX'],
        remoteScope: 'restricted',
      });
      const logged = mockDebug.mock.calls.filter(([message]: [string]) =>
        message.includes('Atlantis'),
      );
      expect(logged).toHaveLength(1);
    });

    it('accepts a numeric string id and job pages on the configured API host', async () => {
      process.env.JOBICY_API_BASE_URL = 'http://localhost:4011';
      const local = new JobicyProvider();
      mockGet.mockResolvedValueOnce(
        response([
          job({ id: '42', url: 'http://localhost:4011/jobs/42-engineer' }),
        ]),
      );

      const [listing] = await local.search({ query: 'engineer' });

      expect(listing).toMatchObject({
        id: '42',
        url: 'http://localhost:4011/jobs/42-engineer',
      });
    });

    it('skips jobs without an id or a Jobicy job page URL', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ url: 'https://evil.example/jobs/152539' }),
          job({ url: 'https://jobicy.com.evil.example/jobs/1' }),
          job({ url: 'javascript:alert(1)' }),
          job({ url: undefined }),
          job({ id: undefined }),
          job({ id: 'abc' }),
          job({ id: -3 }),
          null,
          'not a job',
          job(),
        ]),
      );

      const listings = await provider.search({ query: 'engineer' });

      expect(listings.map((listing) => listing.id)).toEqual(['152539']);
    });
  });

  describe('alongside Himalayas', () => {
    /** The real Enumerate job of both boards, the Jobicy one with overrides. */
    async function bothBoards(jobicyOverrides: RawJob = {}) {
      process.env.HIMALAYAS_MIN_INTERVAL_MS = '0';
      const himalayas = new HimalayasProvider();
      const enumerate = HIMALAYAS_RESTRICTED.jobs.filter(
        (raw) => raw.companyName === 'Enumerate',
      );
      mockGet
        .mockResolvedValueOnce(response(enumerate))
        .mockResolvedValueOnce(
          response([{ ...ENUMERATE_JOB, ...jobicyOverrides }]),
        );

      const fromHimalayas = await himalayas.search({
        query: 'php react',
        filters: { country: 'AR' },
      });
      const fromJobicy = await provider.search({
        query: 'php react',
        filters: { country: 'AR' },
      });
      return { fromHimalayas, fromJobicy };
    }

    it('keeps the two copies apart when Jobicy names more countries', async () => {
      const { fromHimalayas, fromJobicy } = await bothBoards();

      expect(fromHimalayas).toHaveLength(1);
      expect(fromHimalayas[0].locationRestrictions).toHaveLength(20);
      expect(fromJobicy).toEqual([
        expect.objectContaining({
          id: '154461',
          title: 'PHP & React Software Engineer',
          company: 'Enumerate',
          location: 'Remote: LATAM',
          salaryMin: 36000,
          salaryMax: 42000,
        }),
      ]);

      // LATAM (52 countries) is wider than Himalayas' 20: merging into the
      // Himalayas copy would hide the job from candidates in the others.
      const kept = new DeduplicationService().deduplicate([
        ...fromHimalayas,
        ...fromJobicy,
      ]);

      expect(kept.map((listing) => listing.source)).toEqual([
        'himalayas',
        'jobicy',
      ]);
    });

    it('is merged with the Himalayas copy when that one covers its countries', async () => {
      const { fromHimalayas, fromJobicy } = await bothBoards({
        jobGeo: 'Argentina,  Brazil',
      });

      const merged = new DeduplicationService().deduplicate([
        ...fromHimalayas,
        ...fromJobicy,
      ]);

      expect(merged).toHaveLength(1);
      expect(merged[0]).toMatchObject({
        source: 'himalayas',
        sourceTags: ['himalayas', 'jobicy'],
        sourceIds: {
          himalayas: 'enumerate--php-react-software-engineer',
          jobicy: '154461',
        },
      });
    });
  });

  describe('errors', () => {
    it('throws invalid_response when jobs is not an array', async () => {
      mockGet.mockResolvedValueOnce({ data: { success: false } });

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as JobProviderError).kind).toBe('invalid_response');
    });

    it('fails fast on 429 as rate_limited', async () => {
      mockGet.mockRejectedValueOnce(axiosError('Too Many', { status: 429 }));

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('rate_limited');
      expect((error as JobProviderError).status).toBe(429);
      expect((error as JobProviderError).provider).toBe('jobicy');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each([400, 404, 408])('fails fast on HTTP %s', async (status) => {
      mockGet.mockRejectedValueOnce(axiosError('Client error', { status }));

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect((error as JobProviderError).status).toBe(status);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('retries a 5xx once, one second later, and then succeeds', async () => {
      jest.useFakeTimers();
      mockGet
        .mockRejectedValueOnce(axiosError('Bad Gateway', { status: 502 }))
        .mockResolvedValueOnce(response([job()]));

      const pending = provider.search({ query: 'engineer' });
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toHaveLength(1);
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('gives up after one retry of a network error', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(axiosError('reset', { code: 'ECONNRESET' }));

      const error = await settleWithTimers(provider.search({ query: 'q' }));

      expect((error as JobProviderError).kind).toBe('http');
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('reports a request timeout as timeout after its retry', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValue(
        axiosError('timeout', { code: 'ECONNABORTED' }),
      );

      const error = await settleWithTimers(provider.search({ query: 'q' }));

      expect((error as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('does not retry an error that is not from the HTTP client', async () => {
      mockGet.mockRejectedValueOnce(new Error('boom'));

      const error = await provider.search({ query: 'q' }).catch((e) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('pauses every request after a 429 for its Retry-After', async () => {
      jest.useFakeTimers();
      mockGet.mockRejectedValueOnce(
        axiosError('Too Many', {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
      );
      await provider.search({ query: 'one' }).catch(() => undefined);
      mockGet.mockResolvedValue(response([]));

      // A caller that cannot wait 30 s gives up at its own deadline; its
      // request waits for the pause and is kept for reuse.
      const impatient = provider
        .search({ query: 'two' }, { deadline: Date.now() + 10_000 })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(((await impatient) as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(1);

      const patient = provider.search({ query: 'three' });
      await jest.advanceTimersByTimeAsync(19_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(patient).resolves.toEqual([]);
      expect(mockGet).toHaveBeenCalledTimes(3);
      await expect(provider.search({ query: 'two' })).resolves.toEqual([]);
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('pauses 60 s after a 429 without Retry-After and refuses the queued calls', async () => {
      jest.useFakeTimers();
      process.env.JOBICY_MIN_INTERVAL_MS = '2000';
      const spaced = new JobicyProvider();
      mockGet
        .mockRejectedValueOnce(axiosError('Too Many', { status: 429 }))
        .mockResolvedValue(response([]));

      const first = spaced.search({ query: 'one' }).catch((e: unknown) => e);
      const queued = spaced.search({ query: 'two' }).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(0);

      expect(((await first) as JobProviderError).kind).toBe('rate_limited');
      expect(((await queued) as JobProviderError).kind).toBe('rate_limited');
      expect(mockGet).toHaveBeenCalledTimes(1);

      const later = spaced.search({ query: 'three' });
      await jest.advanceTimersByTimeAsync(59_999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(later).resolves.toEqual([]);
    });

    it("gives a shared request its own signal; a caller's abort only stops that caller", async () => {
      let answer!: (value: unknown) => void;
      mockGet.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const first = new AbortController();

      const aborted = provider
        .search({ query: 'q' }, { signal: first.signal })
        .catch((e: unknown) => e);
      const other = provider.search(
        { query: 'q' },
        { signal: new AbortController().signal },
      );
      first.abort();

      expect(((await aborted) as JobProviderError).kind).toBe('timeout');
      const [[, config]] = mockGet.mock.calls as Array<
        [string, { signal: AbortSignal }]
      >;
      expect(config.signal).not.toBe(first.signal);
      expect(config.signal.aborted).toBe(false);
      answer(response([job()]));
      await expect(other).resolves.toHaveLength(1);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('aborts a shared request after its own timeout', async () => {
      jest.useFakeTimers();
      mockGet.mockImplementation(
        (_path: string, config: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            config.signal.addEventListener('abort', () =>
              reject(axiosError('canceled', { code: 'ERR_CANCELED' })),
            );
          }),
      );

      const pending = provider.search({ query: 'q' }).catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(JOBICY_SHARED_REQUEST_TIMEOUT_MS);

      expect(((await pending) as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });
  });

  describe('request spacing', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('starts concurrent requests a second apart by default', async () => {
      delete process.env.JOBICY_MIN_INTERVAL_MS;
      const spaced = new JobicyProvider();
      mockGet.mockResolvedValue(response([]));

      const first = spaced.search({ query: 'one' });
      const second = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(0);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(999);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await Promise.all([first, second]);
    });

    it('honours JOBICY_MIN_INTERVAL_MS', async () => {
      process.env.JOBICY_MIN_INTERVAL_MS = '250';
      const spaced = new JobicyProvider();
      mockGet.mockResolvedValue(response([]));

      const first = spaced.search({ query: 'one' });
      const second = spaced.search({ query: 'two' });

      await jest.advanceTimersByTimeAsync(249);
      expect(mockGet).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(mockGet).toHaveBeenCalledTimes(2);

      await Promise.all([first, second]);
    });

    it('stops a caller at its deadline while its turn has not come', async () => {
      process.env.JOBICY_MIN_INTERVAL_MS = '2000';
      const spaced = new JobicyProvider();
      mockGet.mockResolvedValue(response([]));
      await spaced.search({ query: 'first' });

      const late = spaced
        .search({ query: 'late' }, { deadline: Date.now() + 1000 })
        .catch((e: unknown) => e);
      await jest.advanceTimersByTimeAsync(1000);

      expect(((await late) as JobProviderError).kind).toBe('timeout');
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('does not space requests when the interval is 0', async () => {
      mockGet.mockResolvedValue(response([]));

      await Promise.all([
        provider.search({ query: 'one' }),
        provider.search({ query: 'two' }),
      ]);

      expect(mockGet).toHaveBeenCalledTimes(2);
    });
  });
});

describe('jobicyReach', () => {
  it.each([
    ['Anywhere', 'worldwide', 'Remote, worldwide', 0],
    ['Anywhere,  USA', 'worldwide', 'Remote, worldwide', 0],
    ['anywhere', 'worldwide', 'Remote, worldwide', 0],
    ['USA', 'restricted', 'Remote: United States', 1],
    [
      'Argentina,  Brazil,  Mexico',
      'restricted',
      'Remote: Argentina, Brazil, Mexico',
      3,
    ],
    [
      'Mexico, Brazil, Argentina, Chile',
      'restricted',
      'Remote: Argentina, Brazil +2',
      4,
    ],
    ['LATAM,  Canada,  USA', 'restricted', 'Remote: LATAM, Canada, USA', 54],
    [
      'Brazil,  Canada,  Europe,  USA',
      'restricted',
      'Remote: Brazil, Canada, Europe, USA',
      56,
    ],
    [
      'APAC,  EMEA,  LATAM,  Canada,  USA',
      'restricted',
      'Remote: APAC, EMEA, LATAM, Canada, USA',
      REGION_COUNTRY_CODES.apac.length + 130 + 52 + 2,
    ],
    [
      'Europe, Argentina, Brazil, Chile, Mexico, Peru',
      'restricted',
      'Remote: Europe, Argentina, Brazil, Chile, Mexico, Peru',
      53 + 5,
    ],
    ['LATAM, LATAM, latam', 'restricted', 'Remote: LATAM', 52],
    ['EMEA', 'restricted', 'Remote: EMEA', 52 + 18 + 7 + 22 + 9 + 5 + 17],
    ['Atlantis', 'unknown', 'Remote', 0],
    ['', 'unknown', 'Remote', 0],
    [undefined, 'unknown', 'Remote', 0],
  ])('reads %p as %s, "%s", %p countries', (jobGeo, scope, location, count) => {
    const reach = jobicyReach(jobGeo);

    expect(reach.remoteScope).toBe(scope);
    expect(reach.location).toBe(location);
    expect(reach.locationRestrictions).toHaveLength(count);
  });

  it('expands regions to sorted, distinct codes and reports unknown parts', () => {
    const reach = jobicyReach('LATAM, Atlantis, Argentina, UK');

    expect(reach.locationRestrictions).toEqual(
      [...new Set([...REGION_COUNTRY_CODES.latam, 'GB'])].sort(),
    );
    expect(reach.location).toBe('Remote: LATAM, Argentina, UK');
    expect(reach.unknownParts).toEqual(['Atlantis']);
  });
});

describe('jobicySeniority', () => {
  it.each([
    ['Entry-Level, Junior', 'entry'],
    ['Entry', 'entry'],
    ['Junior', 'entry'],
    ['Midweight', 'mid'],
    ['Mid', 'mid'],
    ['Senior', 'senior'],
    ['Lead', 'lead'],
    ['Manager', 'lead'],
    ['Director', 'director'],
    ['Executive', 'director'],
    ['Senior, Midweight', 'mid'],
    ['Any', undefined],
    ['Wizard', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('maps %p to %p', (jobLevel, expected) => {
    expect(jobicySeniority(jobLevel)).toBe(expected);
  });
});

describe('jobicyPubDate', () => {
  it.each([
    ['2026-10-09T06:19:14+00:00', '2026-10-09T06:19:14.000Z'],
    ['2026-10-09T03:19:14-03:00', '2026-10-09T06:19:14.000Z'],
    ['2026-10-09T06:19:14Z', '2026-10-09T06:19:14.000Z'],
    ['2026-10-09 06:19:14', '2026-10-09T06:19:14.000Z'],
    ['2026-10-09T06:19', '2026-10-09T06:19:00.000Z'],
  ])('reads %p as %p', (value, iso) => {
    expect(jobicyPubDate(value).toISOString()).toBe(iso);
  });

  it.each([undefined, null, '', 'yesterday', 1789810662])(
    'gives an invalid date for %p',
    (value) => {
      expect(Number.isNaN(jobicyPubDate(value).getTime())).toBe(true);
    },
  );
});
