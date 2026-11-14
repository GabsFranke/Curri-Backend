import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { JobProviderError } from '../errors/job-errors';
import {
  WORKABLE_PAGE_TOKEN_TTL_MS,
  WORKABLE_PAGING,
  WorkableProvider,
  workableCountryCodes,
} from './workable.provider';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../postings/listing-normalizers';

// Mock axios: the real Workable API is never called.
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

interface WorkablePage {
  totalSize: number;
  nextPageToken?: string;
  jobs: Array<Record<string, unknown>>;
}

/**
 * Trimmed real `GET https://jobs.workable.com/api/v1/jobs` responses
 * (2026-10-14), descriptions shortened: `query=frontend developer`, and
 * `query=developer&location=Brazil&workplace=remote`.
 */
function fixture(name: string): WorkablePage {
  return JSON.parse(
    readFileSync(join(__dirname, 'fixtures', `${name}.json`), 'utf8'),
  ) as WorkablePage;
}
const FRONTEND = fixture('workable-frontend-developer');
const BRAZIL_REMOTE = fixture('workable-developer-brazil-remote');

/** One job based on the real remote Mate. one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...FRONTEND.jobs[5], ...overrides };
}

const T0 = new Date('2026-10-14T21:00:00.000Z').getTime();

describe('WorkableProvider', () => {
  let provider: WorkableProvider;
  let mockGet: jest.Mock;
  let now: jest.SpyInstance<number, []>;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    // Request spacing has its own tests; keep the rest immediate.
    process.env.WORKABLE_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();
    now = jest.spyOn(Date, 'now').mockReturnValue(T0);

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new WorkableProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    now.mockRestore();
    jest.clearAllMocks();
  });

  /** A response page of `jobs`, with a next page token when given. */
  function page(jobs: unknown[], nextPageToken?: string) {
    return {
      data: { title: 'Workable', totalSize: 100, nextPageToken, jobs },
    };
  }

  describe('configuration', () => {
    it('exposes its source, attribution and syndication terms', () => {
      expect(provider.source).toBe('workable');
      expect(provider.attributionName).toBe('Workable');
      expect(provider.syndicationAllowed).toBe(false);
    });

    it('has a loose search (a search keeps the titles with a search word)', () => {
      expect(provider.looseSearch).toBe(true);
    });

    it('supports the country and remote search filters', () => {
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
    });

    it('keeps the default query-log freshness', () => {
      expect('queryLogTtlMs' in provider).toBe(false);
    });

    it('calls jobs.workable.com with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://jobs.workable.com',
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
  });

  describe('search request', () => {
    it('sends the query as typed, the country name and the remote workplace', async () => {
      mockGet.mockResolvedValueOnce(page([]));

      await provider.search({
        query: ' frontend developer ',
        filters: { country: 'BR', remote: true },
      });

      expect(mockGet).toHaveBeenCalledWith('/api/v1/jobs', {
        params: {
          query: 'frontend developer',
          location: 'Brazil',
          workplace: 'remote',
        },
        signal: undefined,
      });
    });

    it.each([
      [{}, { query: 'react' }],
      [{ country: 'AR' }, { query: 'react', location: 'Argentina' }],
      [{ country: 'US' }, { query: 'react', location: 'United States' }],
      [{ country: 'CI' }, { query: 'react', location: "Cote d'Ivoire" }],
      [{ country: 'ar' }, { query: 'react' }],
      [{ country: 'ZZ', remote: false }, { query: 'react' }],
      [{ remote: true }, { query: 'react', workplace: 'remote' }],
    ])('sends for the filters %p the params %p', async (filters, params) => {
      mockGet.mockResolvedValueOnce(page([]));

      await provider.search({ query: 'react', filters });

      expect(mockGet).toHaveBeenCalledWith('/api/v1/jobs', {
        params,
        signal: undefined,
      });
    });

    it('passes the call options through', async () => {
      mockGet.mockResolvedValueOnce(page([job()]));
      const signal = new AbortController().signal;

      const listings = await provider.search({ query: 'q' }, { signal });

      expect(listings).toHaveLength(1);
      expect(mockGet).toHaveBeenCalledWith('/api/v1/jobs', {
        params: { query: 'q' },
        signal,
      });
    });
  });

  describe('paging', () => {
    const query = {
      query: 'developer',
      filters: { country: 'BR', remote: true },
    };

    it('pages 20 jobs at a time, at most 3 pages', () => {
      expect(provider.paging).toEqual({ pageSize: 20, maxPages: 3 });
      expect(provider.paging).toBe(WORKABLE_PAGING);
    });

    it('reads each later page with the token of the page before', async () => {
      mockGet
        .mockResolvedValueOnce(page([job()], 'token-2'))
        .mockResolvedValueOnce(page([job()], 'token-3'))
        .mockResolvedValueOnce(page([job()]));

      const first = await provider.searchPage(query, { page: 1 });
      const second = await provider.searchPage(query, { page: 2 });
      const third = await provider.searchPage(query, { page: 3 });

      const params = {
        query: 'developer',
        location: 'Brazil',
        workplace: 'remote',
      };
      expect(mockGet.mock.calls).toEqual([
        ['/api/v1/jobs', { params, signal: undefined }],
        [
          '/api/v1/jobs',
          { params: { ...params, pageToken: 'token-2' }, signal: undefined },
        ],
        [
          '/api/v1/jobs',
          { params: { ...params, pageToken: 'token-3' }, signal: undefined },
        ],
      ]);
      expect(first.hasMore).toBe(true);
      expect(second.hasMore).toBe(true);
      expect(third.hasMore).toBe(false);
    });

    it('reads hasMore from the real nextPageToken', async () => {
      mockGet.mockResolvedValueOnce({ data: BRAZIL_REMOTE });

      const first = await provider.searchPage(query, { page: 1 });

      expect(first.hasMore).toBe(true);
      expect(first.listings).toHaveLength(BRAZIL_REMOTE.jobs.length);
    });

    it.each([undefined, '', '  ', 42])(
      'has no more pages for the nextPageToken %p',
      async (token) => {
        mockGet.mockResolvedValueOnce({
          data: { totalSize: 3, nextPageToken: token, jobs: [job()] },
        });

        await expect(
          provider.searchPage(query, { page: 1 }),
        ).resolves.toMatchObject({ hasMore: false });
        await expect(provider.searchPage(query, { page: 2 })).resolves.toEqual({
          listings: [],
          hasMore: false,
        });
        expect(mockGet).toHaveBeenCalledTimes(1);
      },
    );

    it('answers an empty last page, without a request, for a page whose token was never read', async () => {
      await expect(provider.searchPage(query, { page: 2 })).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).not.toHaveBeenCalled();
      expect(mockDebug).toHaveBeenCalledWith(
        'Workable "developer" page 2 not read: no page token',
      );
    });

    it('keeps tokens by query and filters', async () => {
      mockGet.mockResolvedValueOnce(page([job()], 'token-2'));
      await provider.searchPage(query, { page: 1 });

      for (const other of [
        { query: 'designer', filters: query.filters },
        { query: 'developer', filters: { country: 'AR', remote: true } },
        { query: 'developer', filters: { country: 'BR' } },
      ]) {
        await expect(provider.searchPage(other, { page: 2 })).resolves.toEqual({
          listings: [],
          hasMore: false,
        });
      }
      expect(mockGet).toHaveBeenCalledTimes(1);

      mockGet.mockResolvedValueOnce(page([]));
      await provider.searchPage(
        { query: 'Developer', filters: { remote: true, country: 'BR' } },
        { page: 2 },
      );
      expect(mockGet).toHaveBeenLastCalledWith('/api/v1/jobs', {
        params: {
          query: 'Developer',
          location: 'Brazil',
          workplace: 'remote',
          pageToken: 'token-2',
        },
        signal: undefined,
      });
    });

    it('keeps a token 30 minutes', async () => {
      expect(WORKABLE_PAGE_TOKEN_TTL_MS).toBe(30 * 60 * 1000);
      mockGet
        .mockResolvedValueOnce(page([job()], 'token-2'))
        .mockResolvedValueOnce(page([job()], 'token-2b'));
      await provider.searchPage(query, { page: 1 });

      now.mockReturnValue(T0 + WORKABLE_PAGE_TOKEN_TTL_MS - 1);
      await provider.searchPage(query, { page: 2 });
      expect(mockGet).toHaveBeenCalledTimes(2);

      // Page 2 kept the token of page 3 at that time; it expires 30 min later.
      now.mockReturnValue(T0 + 2 * WORKABLE_PAGE_TOKEN_TTL_MS - 2);
      mockGet.mockResolvedValueOnce(page([]));
      await provider.searchPage(query, { page: 3 });
      expect(mockGet).toHaveBeenCalledTimes(3);

      now.mockReturnValue(T0 + 3 * WORKABLE_PAGE_TOKEN_TTL_MS);
      await expect(provider.searchPage(query, { page: 3 })).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
      expect(mockGet).toHaveBeenCalledTimes(3);
    });

    it('reads the newest created date of the raw page', async () => {
      mockGet.mockResolvedValueOnce({ data: FRONTEND });

      const first = await provider.searchPage(
        { query: 'frontend developer' },
        { page: 1 },
      );

      expect(first.newestPostedAt).toEqual(
        new Date('2026-10-14T16:32:15.590Z'),
      );
    });

    it('reads hasMore and the newest date before skipping jobs', async () => {
      mockGet.mockResolvedValueOnce(
        page(
          [
            job({ url: '', created: '2026-10-20T00:00:00Z' }),
            job({ id: '' }),
            job({ id: 'kept', created: '2026-10-01T00:00:00Z' }),
          ],
          'token-2',
        ),
      );

      await expect(provider.searchPage(query, { page: 1 })).resolves.toEqual({
        listings: [expect.objectContaining({ id: 'kept' })],
        hasMore: true,
        newestPostedAt: new Date('2026-10-20T00:00:00Z'),
      });
    });

    it('fails invalid_response, warning, when no job of a page can be read', async () => {
      mockGet.mockResolvedValueOnce(
        page([job({ url: '' }), job({ id: '' })], 'token-2'),
      );

      const error = await provider
        .searchPage(query, { page: 1 })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        kind: 'invalid_response',
        message: 'Workable API: none of the 2 jobs of the page could be read',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'Workable API: none of the 2 jobs of the page could be read',
      );
    });

    it('answers an empty page when the search found no job', async () => {
      mockGet.mockResolvedValueOnce(page([]));

      await expect(provider.searchPage(query, { page: 1 })).resolves.toEqual({
        listings: [],
        hasMore: false,
      });
    });
  });

  describe('mapping the saved real responses', () => {
    it('maps every job of a page', async () => {
      mockGet.mockResolvedValueOnce({ data: FRONTEND });

      const listings = await provider.search({ query: 'frontend developer' });

      expect(listings).toHaveLength(FRONTEND.jobs.length);
      expect(listings.every((listing) => listing.source === 'workable')).toBe(
        true,
      );
      expect(listings.map((listing) => listing.id)).toEqual(
        FRONTEND.jobs.map((raw) => raw.id),
      );
      for (const listing of listings) {
        expect(listing.url).toMatch(/^https:\/\/jobs\.workable\.com\/view\//);
      }
    });

    it('maps a remote job restricted to the country of its location', async () => {
      mockGet.mockResolvedValueOnce({ data: FRONTEND });

      const listings = await provider.search({ query: 'frontend developer' });

      expect(listings[5]).toEqual({
        id: 'b4485c4e-8145-4c3b-b955-c4b6a838bd85',
        title: 'Frontend Engineer',
        company: 'Mate.',
        description: expect.stringContaining('Requirements\n\n'),
        url: 'https://jobs.workable.com/view/ogcBfjM5CPTZaVhAsRD5yv/remote-frontend-engineer-in-united-states-at-mate.',
        location: 'Remote: United States',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['US'],
        employmentType: 'FULLTIME',
        postedDate: new Date('2026-09-30T18:44:21.949Z'),
        source: 'workable',
      });
    });

    it('maps hybrid and on-site jobs to their office country', async () => {
      mockGet.mockResolvedValueOnce({ data: FRONTEND });

      const listings = await provider.search({ query: 'frontend developer' });

      expect(listings[0]).toMatchObject({
        location:
          'Hybrid: Kuala Lumpur, Federal Territory of Kuala Lumpur, Malaysia',
        isRemote: false,
        country: 'MY',
        employmentType: 'FULLTIME',
      });
      expect(listings[0].remoteScope).toBeUndefined();
      expect(listings[2]).toMatchObject({
        title: 'Front-End Developer',
        company: 'EY Greece',
        location: 'Patras, Greece',
        isRemote: false,
        country: 'GR',
        employmentType: undefined,
      });
      expect(listings[7]).toMatchObject({
        location: 'Singapore, Singapore, Singapore',
        isRemote: false,
        country: 'SG',
        employmentType: 'CONTRACTOR',
      });
    });

    it('maps the remote jobs of a country search', async () => {
      mockGet.mockResolvedValueOnce({ data: BRAZIL_REMOTE });

      const listings = await provider.search({
        query: 'developer',
        filters: { country: 'BR', remote: true },
      });

      for (const listing of listings) {
        expect(listing).toMatchObject({
          isRemote: true,
          remoteScope: 'restricted',
          locationRestrictions: ['BR'],
          location: 'Remote: Brazil',
        });
        expect(listing.country).toBeUndefined();
      }
      expect(listings.map((listing) => listing.employmentType)).toEqual([
        'FULLTIME',
        'FULLTIME',
        'FULLTIME',
        'CONTRACTOR',
        undefined,
      ]);
    });

    it('joins the description, requirements and benefits as plain text', async () => {
      mockGet.mockResolvedValueOnce({ data: FRONTEND });

      const listings = await provider.search({ query: 'frontend developer' });

      // The Flexi Group job has all three sections; EY Greece has only a description.
      expect(listings[0].description).toMatch(
        /\n\nRequirements\n\n- [^\n]+\n[^]*\n\nBenefits\n\n- /,
      );
      expect(listings[2].description).not.toMatch(/Requirements|Benefits/);
      for (const listing of listings) {
        expect(listing.description).not.toMatch(/<[a-z/][^>]*>/i);
        expect(listing.description).not.toMatch(/&(amp|nbsp|lt|gt|#\d+);/);
        expect(listing.description.length).toBeGreaterThan(100);
        expect(listing.description.length).toBeLessThanOrEqual(
          MAX_LISTING_DESCRIPTION_LENGTH,
        );
      }
    });
  });

  describe('field rules', () => {
    async function mapOne(overrides: Record<string, unknown>) {
      mockGet.mockResolvedValueOnce(page([job(overrides)]));
      const [listing] = await provider.search({ query: 'q' });
      return listing;
    }

    it.each([
      ['Full-time', 'FULLTIME'],
      ['Part-time', 'PARTTIME'],
      ['Contract', 'CONTRACTOR'],
      ['Temporary', 'CONTRACTOR'],
      ['Internship', 'INTERN'],
      ['Other', undefined],
      ['', undefined],
      [null, undefined],
    ])('maps employmentType %p to %p', async (label, expected) => {
      expect((await mapOne({ employmentType: label })).employmentType).toBe(
        expected,
      );
    });

    it('gives a remote job without a known country an unknown reach', async () => {
      for (const locations of [['TELECOMMUTE'], ['TELECOMMUTE', 'Atlantis']]) {
        expect(await mapOne({ locations })).toMatchObject({
          isRemote: true,
          remoteScope: 'unknown',
          locationRestrictions: [],
          location: 'Remote',
        });
      }
    });

    it('builds the office line from location without locations', async () => {
      expect(
        await mapOne({
          workplace: 'on_site',
          locations: [],
          location: {
            city: 'Rosario',
            subregion: 'Santa Fe',
            countryName: 'Argentina',
          },
        }),
      ).toMatchObject({
        location: 'Rosario, Santa Fe, Argentina',
        isRemote: false,
        country: 'AR',
      });
    });

    it('leaves the remote flag unset for an unknown workplace', async () => {
      const listing = await mapOne({ workplace: undefined });

      expect(listing.isRemote).toBeUndefined();
      expect(listing).toMatchObject({
        location: 'United States',
        country: 'US',
      });
    });

    it('skips jobs without an id, a title or a web URL', async () => {
      mockGet.mockResolvedValueOnce(
        page([
          job({ id: undefined }),
          job({ title: '  ' }),
          job({ url: 'javascript:alert(1)' }),
          job({ id: 'kept' }),
          null,
        ]),
      );

      const listings = await provider.search({ query: 'q' });

      expect(listings.map((listing) => listing.id)).toEqual(['kept']);
    });

    it('falls back for a missing company, description and date', async () => {
      const listing = await mapOne({
        company: undefined,
        description: '',
        requirementsSection: undefined,
        benefitsSection: '<p></p>',
        created: 'yesterday',
      });

      expect(listing.company).toBe('Unknown Company');
      expect(listing.description).toBe('No description available.');
      expect(listing.postedDate.getTime()).toBeNaN();
    });
  });

  describe('failures', () => {
    it('fails as invalid_response when jobs is not an array', async () => {
      mockGet.mockResolvedValueOnce({ data: { jobs: 'none' } });

      await expect(provider.search({ query: 'q' })).rejects.toMatchObject({
        provider: 'workable',
        kind: 'invalid_response',
      });
      expect(mockWarn).toHaveBeenCalledWith(
        'Workable API returned unexpected response structure',
      );
    });

    it('passes HTTP failures on as JobProviderError', async () => {
      mockGet.mockRejectedValueOnce(
        Object.assign(new Error('Bad Request'), {
          isAxiosError: true,
          response: { status: 400, headers: {} },
        }),
      );

      const error = await provider
        .search({ query: 'q' })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({ kind: 'http', status: 400 });
    });
  });
});

describe('workableCountryCodes', () => {
  it.each([
    [['TELECOMMUTE', 'Brazil'], ['BR']],
    [['TELECOMMUTE', 'São Paulo, State of São Paulo, Brazil'], ['BR']],
    [['TELECOMMUTE', 'Istanbul, İstanbul, Turkey'], ['TR']],
    [['TELECOMMUTE', 'Seoul, Seoul, South Korea'], ['KR']],
    [
      ['Lisbon, Portugal', 'Madrid, Spain', 'Porto, Portugal'],
      ['ES', 'PT'],
    ],
    [['TELECOMMUTE'], []],
    [['Nowhere Land'], []],
    ['Brazil', []],
    [undefined, []],
  ])('reads %p as %p', (locations, codes) => {
    expect(workableCountryCodes(locations)).toEqual(codes);
  });
});
