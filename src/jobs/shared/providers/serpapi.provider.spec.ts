import axios from 'axios';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { inspect } from 'util';
import {
  DEFAULT_SERPAPI_QUERY_TTL_MS,
  GOOGLE_JOBS_COUNTRIES,
  NO_SERPAPI_COUNTRY_LOCATION,
  SERPAPI_ACCOUNT_TIMEOUT_MS,
  SERPAPI_HOURLY_CAP_PAUSE_MS,
  SERPAPI_PAGE_TOKEN_TTL_MS,
  SERPAPI_PAGING,
  SerpApiProvider,
  serpApiJobId,
  serpApiPostedDate,
} from './serpapi.provider';
import { JobProviderError } from '../errors/job-errors';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../postings/listing-normalizers';
import { DEFAULT_QUOTA_RECHECK_MS } from './provider-allowance';

// Mock axios: SerpApi is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockWarn = jest.fn();
const mockLog = jest.fn();
const mockDebug = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: mockLog,
    error: jest.fn(),
    debug: mockDebug,
    verbose: jest.fn(),
  })),
}));

const KEY = 'test-serpapi-key-0123456789';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Six days after the saved searches, 25 days before the plan renews. */
const NOW = Date.parse('2026-10-20T12:00:00Z');
const RENEWAL = Date.parse('2026-11-14T00:00:00Z');

type SerpApiPage = {
  jobs_results: Array<Record<string, unknown>>;
  serpapi_pagination?: { next_page_token: string };
} & Record<string, unknown>;

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as T;
}

/**
 * Real `GET /search.json?engine=google_jobs&q=frontend developer&location=
 * Argentina&gl=ar&hl=es` pages 1 and 2 (thumbnails and filters trimmed),
 * and an Account API body without the account's identity.
 */
const PAGE_1 = fixture<SerpApiPage>('serpapi-search-ar');
const PAGE_2 = fixture<SerpApiPage>('serpapi-search-ar-page2');
const ACCOUNT = fixture<Record<string, unknown>>('serpapi-account');

/** One job based on a real one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...PAGE_1.jobs_results[1], ...overrides };
}

function response(jobs: unknown[], nextPageToken?: string) {
  return {
    data: {
      search_metadata: { status: 'Success' },
      jobs_results: jobs,
      ...(nextPageToken
        ? { serpapi_pagination: { next_page_token: nextPageToken } }
        : {}),
    },
  };
}

/** How many days before NOW a listing was posted; undefined when undated. */
function ageInDays(listing: { postedDate: Date }): number | undefined {
  const time = listing.postedDate.getTime();
  return Number.isNaN(time) ? undefined : (NOW - time) / DAY;
}

/** A base64 `job_id` as SerpApi builds it. */
function jobIdOf(fields: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(fields), 'utf8').toString('base64');
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(
  message: string,
  options: { status?: number; data?: unknown } = {},
): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response:
      options.status === undefined
        ? undefined
        : { status: options.status, data: options.data, headers: {} },
  });
}

/** Every line logged at any level, as one string. */
function allLogs(): string {
  return JSON.stringify([
    mockWarn.mock.calls,
    mockLog.mock.calls,
    mockDebug.mock.calls,
  ]);
}

describe('SerpApiProvider', () => {
  let provider: SerpApiProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.SERPAPI_API_KEY = KEY;
    delete process.env.SERPAPI_QUERY_TTL_MS;
    delete process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.SERPAPI_MIN_INTERVAL_MS = '0';
    jest.useFakeTimers({ now: NOW });
    mockWarn.mockClear();
    mockLog.mockClear();
    mockDebug.mockClear();

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new SerpApiProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const searchAr = (query = 'frontend developer') =>
    provider.searchPage({ query, filters: { country: 'AR' } }, { page: 1 });

  describe('configuration', () => {
    it('is metered: off the public board, no attribution', () => {
      expect(provider.source).toBe('serpapi');
      expect(provider.metered).toBe(true);
      expect(provider.publicBoard).toBe(false);
      expect(provider).not.toHaveProperty('attributionName');
    });

    it('forbids syndication: results repost other boards and Google terms are unverified', () => {
      expect(provider.syndicationAllowed).toBe(false);
    });

    it('supports the country search filter only (ltype is deprecated)', () => {
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('pages 10 jobs at a time, at most 3 pages', () => {
      expect(provider.paging).toBe(SERPAPI_PAGING);
      expect(SERPAPI_PAGING).toEqual({ pageSize: 10, maxPages: 3 });
    });

    it('calls serpapi.com with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://serpapi.com',
        timeout: 15000,
        headers: {
          'User-Agent': expect.stringContaining('Curri'),
          Accept: 'application/json',
        },
      });
    });

    it('keeps query-log entries 24 hours unless SERPAPI_QUERY_TTL_MS says otherwise', () => {
      expect(provider.queryLogTtlMs).toBe(DEFAULT_SERPAPI_QUERY_TTL_MS);
      expect(DEFAULT_SERPAPI_QUERY_TTL_MS).toBe(DAY);

      process.env.SERPAPI_QUERY_TTL_MS = '3600000';
      expect(new SerpApiProvider().queryLogTtlMs).toBe(HOUR);

      process.env.SERPAPI_QUERY_TTL_MS = '0';
      expect(new SerpApiProvider().queryLogTtlMs).toBe(DAY);
    });

    it('has no single-job lookup', async () => {
      await expect(provider.getJob()).resolves.toBeNull();
    });

    it('keeps the 104 country codes Google Jobs supports', () => {
      expect(GOOGLE_JOBS_COUNTRIES).toHaveLength(104);
      expect(new Set(GOOGLE_JOBS_COUNTRIES).size).toBe(104);
      expect(GOOGLE_JOBS_COUNTRIES).toEqual(
        expect.arrayContaining(['ar', 'br', 'mx', 'us', 'gb', 'es', 'de']),
      );
      expect(GOOGLE_JOBS_COUNTRIES).not.toContain('au');
    });

    it('fails as not_configured, sending nothing, without SERPAPI_API_KEY', async () => {
      delete process.env.SERPAPI_API_KEY;
      const unconfigured = new SerpApiProvider();

      const error = await unconfigured
        .search({ query: 'frontend developer' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect((error as JobProviderError).kind).toBe('not_configured');
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledWith(
        'SERPAPI_API_KEY is not set: SerpApi calls are disabled',
      );
    });
  });

  describe('search request', () => {
    it('searches Google Jobs from the Location country, in its market language', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await searchAr();

      expect(mockGet).toHaveBeenCalledWith('/search.json', {
        params: {
          engine: 'google_jobs',
          q: 'frontend developer',
          hl: 'es',
          api_key: KEY,
          location: 'Argentina',
          gl: 'ar',
        },
        signal: undefined,
      });
    });

    it.each([
      ['AR', 'es'],
      ['BR', 'pt'],
      ['DE', 'de'],
      ['US', 'en'],
      [undefined, 'en'],
    ])('searches %s in hl=%s', async (country, hl) => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({
        query: 'frontend developer',
        filters: country ? { country } : undefined,
      });

      const { params } = mockGet.mock.calls[0][1] as {
        params: Record<string, string>;
      };
      expect(params.hl).toBe(hl);
    });

    it('sends gl only for a country Google Jobs supports', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({
        query: 'frontend developer',
        filters: { country: 'AU' },
      });

      const { params } = mockGet.mock.calls[0][1] as {
        params: Record<string, string>;
      };
      expect(params.location).toBe('Australia');
      expect(params).not.toHaveProperty('gl');
    });

    it.each([
      ['CD', 'Democratic Republic of the Congo'],
      ['KN', 'Saint Kitts and Nevis'],
    ])(
      'sends a plain name for %s where the English one is unusual',
      async (country, name) => {
        mockGet.mockResolvedValueOnce(response([]));

        await provider.search({
          query: 'frontend developer',
          filters: { country },
        });

        const { params } = mockGet.mock.calls[0][1] as {
          params: Record<string, string>;
        };
        expect(params.location).toBe(name);
      },
    );

    it.each([
      ['HK', 'hk'],
      ['PS', 'ps'],
    ])(
      'sends only gl for %s, which SerpApi has no Country location for',
      async (country, gl) => {
        mockGet.mockResolvedValueOnce(response([]));

        await provider.search({
          query: 'frontend developer',
          filters: { country },
        });

        const { params } = mockGet.mock.calls[0][1] as {
          params: Record<string, string>;
        };
        expect(params).not.toHaveProperty('location');
        expect(params.gl).toBe(gl);
        expect(NO_SERPAPI_COUNTRY_LOCATION.has(country)).toBe(true);
      },
    );

    it.each(['AX', 'MO', 'RE', 'TC'])(
      'declines %s, which neither location nor gl can place a search in',
      async (country) => {
        const query = { query: 'frontend developer', filters: { country } };

        expect(provider.canSearch(query)).toBe(false);
        await expect(provider.searchPage(query, { page: 1 })).resolves.toEqual({
          listings: [],
          hasMore: false,
        });
        expect(mockGet).not.toHaveBeenCalled();
        expect(provider.canSearch({ query: 'frontend developer' })).toBe(true);
        expect(
          provider.canSearch({
            query: 'frontend developer',
            filters: { country: 'AR' },
          }),
        ).toBe(true);
      },
    );

    it('sends neither location nor gl without a Location, and never no_cache', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await provider.search({ query: '  frontend developer ' });

      expect(mockGet.mock.calls[0][1]).toEqual({
        params: {
          engine: 'google_jobs',
          q: 'frontend developer',
          hl: 'en',
          api_key: KEY,
        },
        signal: undefined,
      });
    });

    it('can search while the quota lasts', () => {
      expect(provider.canSearch()).toBe(true);
    });
  });

  describe('mapping the saved real response', () => {
    it('maps every job with its htidocid, a clean link and a tidy description', async () => {
      mockGet.mockResolvedValueOnce({ data: PAGE_1 });

      const { listings } = await searchAr();

      expect(listings).toHaveLength(10);
      expect(listings.map((listing) => listing.id)).toContain(
        'CpcPXE-71K6My__vAAAAAA==',
      );
      expect(new Set(listings.map((listing) => listing.id)).size).toBe(10);
      for (const listing of listings) {
        expect(listing.source).toBe('serpapi');
        expect(listing.url).toMatch(/^https:\/\//);
        expect(listing.url).not.toContain('utm_');
        expect(listing.description).not.toMatch(/\n{3,}/);
        expect(listing.description.length).toBeGreaterThan(400);
        expect(listing.descriptionComplete).toBeUndefined();
      }
      expect(listings[0]).toMatchObject({
        title: 'Senior Nuxt 3 Frontend Engineer - Remote & Flexible Hours',
        company: 'BairesDev',
        url: 'https://bebee.com/ar/jobs/senior-nuxt-3-frontend-engineer-remote-flexible-hours-bairesdev-peru--talent-641145826725465996',
      });
    });

    it('reads on-site jobs in the searched country, whatever the town', async () => {
      mockGet.mockResolvedValueOnce({ data: PAGE_1 });

      const { listings } = await searchAr();

      // "Argentina" and "Perú, La Pampa" (a town of La Pampa, Argentina).
      expect(listings.map((listing) => listing.location)).toEqual(
        expect.arrayContaining(['Argentina', 'Perú, La Pampa']),
      );
      for (const listing of listings) {
        expect(listing).toMatchObject({ isRemote: false, country: 'AR' });
        expect(listing.remoteScope).toBeUndefined();
      }
    });

    it('reads the ages and schedules of the Spanish extensions', async () => {
      mockGet.mockResolvedValueOnce({ data: PAGE_1 });

      const page = await searchAr();

      // "hace N días" in page order; two jobs give no age and are undated.
      expect(page.listings.map((listing) => ageInDays(listing))).toEqual([
        3,
        28,
        4,
        10,
        undefined,
        4,
        9,
        undefined,
        4,
        6,
      ]);
      // "Tiempo completo", but "Contratista" for the fifth job.
      expect(page.listings.map((listing) => listing.employmentType)).toEqual([
        'FULLTIME',
        'FULLTIME',
        'FULLTIME',
        'FULLTIME',
        'CONTRACTOR',
        'FULLTIME',
        'FULLTIME',
        'FULLTIME',
        'FULLTIME',
        'FULLTIME',
      ]);
      expect(page.newestPostedAt?.getTime()).toBe(NOW - 3 * DAY);
    });

    it('reads "Medio tiempo" of the second Spanish page as part-time', async () => {
      mockGet.mockResolvedValueOnce({ data: PAGE_2 });

      const { listings } = await searchAr();

      expect(listings.map((listing) => listing.employmentType)).toEqual([
        'FULLTIME',
        'PARTTIME',
        'FULLTIME',
      ]);
      expect(listings.map((listing) => ageInDays(listing))).toEqual([
        5,
        undefined,
        4,
      ]);
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: Record<string, unknown>) {
      mockGet.mockResolvedValueOnce(response([job(overrides)]));
      return (await searchAr()).listings[0];
    }

    it('reads the age and the schedule of English extensions', async () => {
      const listing = await mapOne({
        extensions: ['22 hours ago', 'Full-time', 'Health insurance'],
      });

      expect(listing.postedDate.getTime()).toBe(NOW - 22 * HOUR);
      expect(listing.employmentType).toBe('FULLTIME');
    });

    it.each([
      [['1 day ago'], NOW - DAY],
      [['3 days ago'], NOW - 3 * DAY],
      [['3 weeks ago'], NOW - 21 * DAY],
      [['2 months ago'], NOW - 60 * DAY],
      [['30+ days ago', 'Part-time'], NOW - 30 * DAY],
      [['hace 3 días'], NOW - 3 * DAY],
      [['Hace 3 dias'], NOW - 3 * DAY],
      [['hace 1 hora'], NOW - HOUR],
      [['hace 2 semanas'], NOW - 14 * DAY],
      [['hace 1 mes'], NOW - 30 * DAY],
      [['30+ días'], NOW - 30 * DAY],
      [['há 2 dias'], NOW - 2 * DAY],
      [['ha 1 dia'], NOW - DAY],
      [['há 2 meses'], NOW - 60 * DAY],
      [['il y a 5 heures'], NOW - 5 * HOUR],
      [['il y a 1 jour'], NOW - DAY],
      [['il y a 1 semaine'], NOW - 7 * DAY],
      [['il y a 2 mois'], NOW - 60 * DAY],
      [['vor 3 Tagen'], NOW - 3 * DAY],
      [['vor 1 Stunde'], NOW - HOUR],
      [['vor 2 Wochen'], NOW - 14 * DAY],
      [['vor 1 Monat'], NOW - 30 * DAY],
      [['2 settimane fa'], NOW - 14 * DAY],
      [['1 giorno fa'], NOW - DAY],
      [['5 ore fa'], NOW - 5 * HOUR],
      [['2 mesi fa'], NOW - 60 * DAY],
      [['3 dagen geleden'], NOW - 3 * DAY],
      [['5 uur geleden'], NOW - 5 * HOUR],
      [['1 week geleden'], NOW - 7 * DAY],
      [['1 maand geleden'], NOW - 30 * DAY],
      [['3 dni temu'], NOW - 3 * DAY],
      [['1 dzień temu'], NOW - DAY],
      [['2 godziny temu'], NOW - 2 * HOUR],
      [['2 tygodnie temu'], NOW - 14 * DAY],
      [['5 miesięcy temu'], NOW - 150 * DAY],
      [['De $1 M a $1,4 M por año', 'hace 4 días'], NOW - 4 * DAY],
      [['40 horas semanales'], undefined],
      [['hace 3 años'], undefined],
      [['Tiempo completo'], undefined],
      [[], undefined],
    ])('reads %j as posted at %p', (extensions, expected) => {
      expect(serpApiPostedDate(extensions, NOW)?.getTime()).toBe(expected);
    });

    it('leaves a job undated, as other sources do, when no extension gives its age', async () => {
      const listing = await mapOne({ extensions: ['Publicado ayer'] });

      expect(Number.isNaN(listing.postedDate.getTime())).toBe(true);
    });

    it.each([
      ['Full-time', 'FULLTIME'],
      ['Part-time', 'PARTTIME'],
      ['Contractor', 'CONTRACTOR'],
      ['Internship', 'INTERN'],
      ['Tiempo completo', 'FULLTIME'],
      ['Jornada completa', 'FULLTIME'],
      ['Medio tiempo', 'PARTTIME'],
      ['Tiempo parcial', 'PARTTIME'],
      ['Contratista', 'CONTRACTOR'],
      ['Por contrato', 'CONTRACTOR'],
      ['Con contrato', 'CONTRACTOR'],
      ['Prácticas', 'INTERN'],
      ['Pasantía', 'INTERN'],
      ['Tempo integral', 'FULLTIME'],
      ['Meio período', 'PARTTIME'],
      ['Prestador de serviços', 'CONTRACTOR'],
      ['Estágio', 'INTERN'],
      ['Temps plein', 'FULLTIME'],
      ['Temps partiel', 'PARTTIME'],
      ['Prestataire', 'CONTRACTOR'],
      ['Stage', 'INTERN'],
      ['Vollzeit', 'FULLTIME'],
      ['Teilzeit', 'PARTTIME'],
      ['Auftragnehmer', 'CONTRACTOR'],
      ['Praktikum', 'INTERN'],
      ['Tempo pieno', 'FULLTIME'],
      ['Collaboratore', 'CONTRACTOR'],
      ['Tirocinio', 'INTERN'],
      ['Seguro de salud', undefined],
    ])('maps the schedule %s to %p', async (label, expected) => {
      const listing = await mapOne({ extensions: ['5 days ago', label] });

      expect(listing.employmentType).toBe(expected);
    });

    it.each([
      ['"Work from home"', { extensions: ['Work from home', 'Contractor'] }],
      ['"Desde casa"', { extensions: ['hace 3 días', 'Desde casa'] }],
      ['"Teletrabajo"', { extensions: ['Teletrabajo'] }],
      ['"Remoto"', { extensions: ['Remoto'] }],
      ['"Home office"', { extensions: ['Home office'] }],
      ['"Trabalho remoto"', { extensions: ['Trabalho remoto'] }],
      ['"Télétravail"', { extensions: ['Télétravail'] }],
      ['"Homeoffice"', { extensions: ['Homeoffice'] }],
      ['work_from_home', { detected_extensions: { work_from_home: true } }],
      ['"Anywhere"', { location: 'Anywhere' }],
    ])(
      'reads %s as remote, restricted to the searched country',
      async (_label, overrides: Record<string, unknown>) => {
        const listing = await mapOne(overrides);

        expect(listing).toMatchObject({
          isRemote: true,
          remoteScope: 'restricted',
          locationRestrictions: ['AR'],
          location: 'Remote: Argentina',
        });
        expect(listing.country).toBeUndefined();
      },
    );

    it('leaves the reach of a remote job unknown without a Location', async () => {
      mockGet.mockResolvedValueOnce(
        response([job({ extensions: ['Work from home'] })]),
      );

      const [listing] = await provider.search({ query: 'frontend developer' });

      expect(listing).toMatchObject({
        isRemote: true,
        remoteScope: 'unknown',
        location: 'Remote',
      });
      expect(listing).not.toHaveProperty('locationRestrictions');
    });

    it('takes the country of an on-site job from the last part of its location', async () => {
      expect(await mapOne({ location: 'Lima, Peru' })).toMatchObject({
        country: 'PE',
        location: 'Lima, Peru',
      });
      // A two-letter part is a state or province code ("CA" is California,
      // not Canada): no country, not the searched one.
      for (const location of ['Los Angeles, CA', 'Toronto, ON', 'TX']) {
        const listing = await mapOne({ location });
        expect(listing.country).toBeUndefined();
        expect(listing.location).toBe(location);
      }
      // But "UK" and "US" are not state codes.
      expect(await mapOne({ location: 'London, UK' })).toMatchObject({
        country: 'GB',
      });
      expect(await mapOne({ location: 'Springfield, US' })).toMatchObject({
        country: 'US',
      });
      // A longer unknown name (a town) is in the searched country, and so
      // is a two-character name in another script.
      expect(await mapOne({ location: 'Perú, La Pampa' })).toMatchObject({
        country: 'AR',
      });
      expect(await mapOne({ location: '上海' })).toMatchObject({
        country: 'AR',
      });
      expect(await mapOne({ location: '' })).toMatchObject({
        country: 'AR',
        location: 'Argentina',
      });
    });

    it('leaves the country of an on-site job unknown without a Location or a named country', async () => {
      mockGet.mockResolvedValueOnce(
        response([job({ location: 'Austin, TX' })]),
      );

      const [listing] = await provider.search({ query: 'frontend developer' });

      expect(listing.country).toBeUndefined();
      expect(listing.location).toBe('Austin, TX');
    });

    it('links the first usable apply option without utm parameters, else the share link', async () => {
      expect(
        await mapOne({
          apply_options: [
            { title: 'Broken', link: 'javascript:alert(1)' },
            {
              title: 'Expertini',
              link: 'https://ar.expertini.com/job/frontend-610994985882557638/?utm_source=pdf_search&ref=7&utm_campaign=google_jobs_apply&utm_medium=organic',
            },
          ],
        }),
      ).toMatchObject({
        url: 'https://ar.expertini.com/job/frontend-610994985882557638/?ref=7',
      });

      expect(
        await mapOne({
          apply_options: [],
          share_link: 'https://www.google.com/search?ibp=htl;jobs&htidocid=x',
        }),
      ).toMatchObject({
        url: 'https://www.google.com/search?ibp=htl;jobs&htidocid=x',
      });
    });

    it('skips jobs without a title, a usable link or a job_id', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ title: '  ' }),
          job({ apply_options: undefined, share_link: 'ftp://example.com' }),
          job({ job_id: undefined }),
          job(),
        ]),
      );

      const { listings } = await searchAr();

      expect(listings).toHaveLength(1);
    });

    it('keeps one listing per htidocid, as job_ids change between searches', async () => {
      const fields = { job_title: 'Dev', htidocid: 'abc123==' };
      mockGet.mockResolvedValueOnce(
        response([
          job({ job_id: jobIdOf({ ...fields, fc: 'one' }) }),
          job({ job_id: jobIdOf({ ...fields, fc: 'two' }) }),
        ]),
      );

      const { listings } = await searchAr();

      expect(listings).toHaveLength(1);
      expect(listings[0].id).toBe('abc123==');
    });

    it('warns once per process when job_ids fall back to a hash', async () => {
      Reflect.set(SerpApiProvider, 'hashedIdsWarned', false);
      mockGet.mockResolvedValue(
        response([
          job({ job_id: 'not base64 json' }),
          job({ job_id: jobIdOf({ job_title: 'Dev' }) }),
        ]),
      );

      await searchAr();
      await new SerpApiProvider().search({
        query: 'frontend developer',
        filters: { country: 'AR' },
      });

      expect(
        mockWarn.mock.calls.filter(([line]) =>
          String(line).includes('fall back to a hash'),
        ),
      ).toEqual([
        [
          'Google Jobs (SerpApi): a job_id did not decode to an htidocid; such ids fall back to a hash of job_id, which changes between searches (warned once)',
        ],
      ]);
    });

    it('hashes a job_id that holds no htidocid', () => {
      const sha1 = (text: string) =>
        createHash('sha1').update(text).digest('hex').slice(0, 32);

      expect(serpApiJobId('not base64 json')).toBe(sha1('not base64 json'));
      const noDocId = jobIdOf({ job_title: 'Dev' });
      expect(serpApiJobId(noDocId)).toBe(sha1(noDocId));
    });

    it('caps long descriptions and fills empty ones', async () => {
      const long = await mapOne({ description: 'a'.repeat(20000) });
      expect(long.description).toHaveLength(MAX_LISTING_DESCRIPTION_LENGTH);

      const empty = await mapOne({ description: undefined });
      expect(empty.description).toBe('No description available.');
    });

    it('keeps the line breaks of a plain-text description', async () => {
      const listing = await mapOne({
        description: 'Role\r\n: Frontend  \n\n\n\nLocation\n: Remote\n',
      });

      expect(listing.description).toBe(
        'Role\n: Frontend\n\nLocation\n: Remote',
      );
    });
  });

  describe('paging', () => {
    const TOKEN_2 = PAGE_1.serpapi_pagination?.next_page_token as string;
    const TOKEN_3 = PAGE_2.serpapi_pagination?.next_page_token as string;
    const pageAr = (page: number, country = 'AR') =>
      provider.searchPage(
        { query: 'frontend developer', filters: { country } },
        { page },
      );

    it('reads the next pages with the token the previous page returned', async () => {
      mockGet
        .mockResolvedValueOnce({ data: PAGE_1 })
        .mockResolvedValueOnce({ data: PAGE_2 })
        .mockResolvedValueOnce(response([job()], 'a-fourth-page'));

      const first = await pageAr(1);
      const second = await pageAr(2);
      const third = await pageAr(3);

      expect(first.hasMore).toBe(true);
      expect(second).toMatchObject({ hasMore: true });
      expect(second.listings).toHaveLength(3);
      expect(third.hasMore).toBe(true);
      const sent = mockGet.mock.calls.map(
        ([, config]) => (config as { params: Record<string, string> }).params,
      );
      expect(sent[0]).not.toHaveProperty('next_page_token');
      expect(sent[1]).toMatchObject({
        q: 'frontend developer',
        location: 'Argentina',
        gl: 'ar',
        next_page_token: TOKEN_2,
      });
      expect(sent[2]).toMatchObject({ next_page_token: TOKEN_3 });
      // No fourth page is read.
      await expect(pageAr(4)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('has no more without a next-page token', async () => {
      mockGet.mockResolvedValueOnce(response([job()]));

      await expect(pageAr(1)).resolves.toMatchObject({ hasMore: false });
      await expect(pageAr(2)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('keeps tokens per query and Location, for 30 minutes', async () => {
      mockGet.mockResolvedValue({ data: PAGE_1 });
      await pageAr(1);

      await expect(pageAr(2, 'BR')).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);

      jest.setSystemTime(NOW + SERPAPI_PAGE_TOKEN_TTL_MS);
      await expect(pageAr(2)).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('reports the newest age read from the page', async () => {
      mockGet.mockResolvedValueOnce(
        response([
          job({ extensions: ['3 days ago'] }),
          job({
            extensions: ['5 hours ago'],
            job_id: jobIdOf({ htidocid: 'b' }),
          }),
          job({
            extensions: ['Full-time'],
            job_id: jobIdOf({ htidocid: 'c' }),
          }),
        ]),
      );

      const page = await searchAr();

      expect(page.newestPostedAt?.getTime()).toBe(NOW - 5 * HOUR);
    });
  });

  describe('answers without jobs', () => {
    it('reads "Google hasn\'t returned any results" as an empty page', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          search_metadata: { status: 'Success' },
          error: "Google hasn't returned any results for this query.",
        },
      });

      await expect(searchAr()).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockWarn).not.toHaveBeenCalled();
      expect(mockLog).toHaveBeenCalledWith(
        'Google Jobs (SerpApi): no results for "frontend developer" in AR (page 1)',
      );
    });

    it.each([
      [
        'search_metadata.status "Error"',
        { search_metadata: { status: 'Error' }, jobs_results: [] },
      ],
      [
        'another error',
        {
          search_metadata: { status: 'Success' },
          error: `Unsupported location for ${KEY}.`,
        },
      ],
    ])('fails a 200 with %s as http', async (_label, data) => {
      mockGet.mockResolvedValueOnce({ data });

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('http');
      expect((error as Error).message).not.toContain(KEY);
      expect(allLogs()).not.toContain(KEY);
    });

    it.each<[string, string, (data: unknown) => void]>([
      [
        'a 200 with an error',
        'http',
        (data) => mockGet.mockResolvedValueOnce({ data }),
      ],
      [
        'a 429 (the hourly cap)',
        'quota_exhausted',
        (data) =>
          mockGet.mockRejectedValueOnce(
            axiosError('Request failed with status code 429', {
              status: 429,
              data,
            }),
          ),
      ],
    ])(
      'leaves no part of a key echoed across the 200-character cut of the error text (%s)',
      async (_label, kind, answer) => {
        const longKey = 'Zq7xK2mPa9LwR4tY8vBn3cHd6fGj1sQe5uWo0iXyTkMe';
        process.env.SERPAPI_API_KEY = longKey;
        provider = new SerpApiProvider();
        // The key starts at character 160 and ends past 200.
        answer({
          search_metadata: { status: 'Success' },
          error: `${'Unsupported location for key: '.padEnd(160, '.')}${longKey}.`,
        });

        const error = await searchAr().catch((e: unknown) => e);

        expect((error as JobProviderError).kind).toBe(kind);
        const seen = `${(error as Error).message}\n${allLogs()}`;
        expect(seen).toContain('[redacted]');
        for (let index = 0; index + 8 <= longKey.length; index += 1) {
          expect(seen).not.toContain(longKey.slice(index, index + 8));
        }
      },
    );

    it('fails invalid_response, warning, when no job of a page can be read', async () => {
      mockGet.mockResolvedValueOnce(
        response([job({ title: ' ' }), job({ job_id: undefined })]),
      );

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({
        kind: 'invalid_response',
        message:
          'Google Jobs (SerpApi): none of the 2 jobs of the page could be read',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'Google Jobs (SerpApi): none of the 2 jobs of the page could be read',
      );
    });

    it('answers an empty page when the search found no job', async () => {
      mockGet.mockResolvedValueOnce(response([]));

      await expect(searchAr()).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
    });

    it('fails invalid_response when jobs_results is not an array', async () => {
      mockGet.mockResolvedValueOnce({
        data: { search_metadata: { status: 'Success' }, jobs_results: {} },
      });

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('invalid_response');
    });
  });

  describe('refusals and the quota', () => {
    const OUT_OF_SEARCHES = axiosError('Request failed with status code 429', {
      status: 429,
      data: { error: 'Your account has run out of searches.' },
    });

    /** Search answers `searchFailure`; the Account API answers `account()`. */
    function serve(
      searchFailure: Error,
      account: () => Promise<unknown> = () =>
        Promise.resolve({
          // The real body echoes the key: it must never be logged.
          data: { ...ACCOUNT, api_key: KEY, total_searches_left: 0 },
        }),
    ): void {
      mockGet.mockImplementation((path: string) =>
        path === '/account.json' ? account() : Promise.reject(searchFailure),
      );
    }

    it.each([401, 403])(
      'fails a %i as not_configured, keeping the key out of the error',
      async (status) => {
        mockGet.mockRejectedValueOnce(
          axiosError('Request failed', {
            status,
            data: { error: 'Invalid API key.' },
          }),
        );

        const error = await searchAr().catch((e: unknown) => e);

        expect((error as JobProviderError).kind).toBe('not_configured');
        expect((error as Error).message).toContain('Invalid API key.');
        expect(inspect(error, { depth: 20, showHidden: true })).not.toContain(
          KEY,
        );
        expect(provider.canSearch()).toBe(true);
      },
    );

    it('pauses until the plan renews when the monthly searches ran out', async () => {
      serve(OUT_OF_SEARCHES);

      const error = await searchAr().catch((e: unknown) => e);
      // The renewal lookup runs on its own, after the search failed.
      await jest.advanceTimersByTimeAsync(0);

      expect((error as JobProviderError).kind).toBe('quota_exhausted');
      expect(mockGet).toHaveBeenLastCalledWith('/account.json', {
        params: { api_key: KEY },
        signal: undefined,
      });
      expect(mockLog).toHaveBeenCalledWith(
        'Google Jobs (SerpApi): the plan renews on 2026-11-14T00:00:00.000Z; searches stay paused at least until then',
      );
      expect(allLogs()).not.toContain(KEY);
      expect(provider.canSearch()).toBe(false);

      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS + HOUR);
      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(RENEWAL);
      expect(provider.canSearch()).toBe(true);
    });

    it('sends nothing while paused', async () => {
      serve(OUT_OF_SEARCHES);
      await searchAr().catch(() => undefined);
      mockGet.mockClear();

      const error = await searchAr().catch((e: unknown) => e);

      expect(error).toMatchObject({ kind: 'quota_exhausted', notSent: true });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it.each([
      [
        'searches are left',
        () => Promise.resolve({ data: { ...ACCOUNT, total_searches_left: 3 } }),
      ],
      [
        'the renewal date is unusable',
        () =>
          Promise.resolve({
            data: { ...ACCOUNT, total_searches_left: 0, plan_renewal_date: '' },
          }),
      ],
      [
        'the lookup fails',
        () => Promise.reject(axiosError('Server error', { status: 500 })),
      ],
    ])(
      'keeps the recheck pause when %s',
      async (_label, account: () => Promise<unknown>) => {
        serve(OUT_OF_SEARCHES, account);

        await searchAr().catch(() => undefined);
        await jest.advanceTimersByTimeAsync(0);

        expect(provider.canSearch()).toBe(false);
        jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS);
        expect(provider.canSearch()).toBe(true);
        expect(mockLog).not.toHaveBeenCalledWith(
          expect.stringContaining('plan renews'),
        );
      },
    );

    it('looks the renewal date up on its own, once at a time: a slow lookup never makes the search a timeout', async () => {
      let answer: (value: unknown) => void = () => undefined;
      serve(
        OUT_OF_SEARCHES,
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      );
      const controller = new AbortController();
      const search = () =>
        provider
          .searchPage(
            { query: 'frontend developer', filters: { country: 'AR' } },
            { page: 1, signal: controller.signal, deadline: NOW + 1_000 },
          )
          .catch((e: unknown) => e);
      const accountCalls = () =>
        mockGet.mock.calls.filter(([path]) => path === '/account.json');

      const errors = await Promise.all([search(), search()]);
      controller.abort();

      for (const error of errors) {
        expect(error).toBeInstanceOf(JobProviderError);
        expect(error).toMatchObject({ kind: 'quota_exhausted' });
      }
      // No caller's signal: the lookup outlives the search that started it.
      expect(accountCalls()).toEqual([
        ['/account.json', { params: { api_key: KEY }, signal: undefined }],
      ]);
      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({ timeout: SERPAPI_ACCOUNT_TIMEOUT_MS }),
      );
      expect(SERPAPI_ACCOUNT_TIMEOUT_MS).toBe(10_000);

      answer({ data: { ...ACCOUNT, total_searches_left: 0 } });
      await jest.advanceTimersByTimeAsync(0);
      expect(mockLog).toHaveBeenCalledWith(
        'Google Jobs (SerpApi): the plan renews on 2026-11-14T00:00:00.000Z; searches stay paused at least until then',
      );
      jest.setSystemTime(NOW + DEFAULT_QUOTA_RECHECK_MS + HOUR);
      expect(provider.canSearch()).toBe(false);
    });

    it('pauses 15 minutes for any other 429 (the hourly cap)', async () => {
      serve(
        axiosError('Request failed with status code 429', {
          status: 429,
          data: { error: 'Too many requests this hour.' },
        }),
      );

      const error = await searchAr().catch((e: unknown) => e);

      expect((error as JobProviderError).kind).toBe('quota_exhausted');
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining(
          'Google Jobs (SerpApi): hourly search limit reached: Too many requests this hour.; searches paused until',
        ),
      );
      expect(provider.canSearch()).toBe(false);
      jest.setSystemTime(NOW + SERPAPI_HOURLY_CAP_PAUSE_MS);
      expect(provider.canSearch()).toBe(true);
    });
  });
});
