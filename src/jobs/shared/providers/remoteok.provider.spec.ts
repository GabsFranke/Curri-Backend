import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { JobListing } from '../../types/job.types';
import { REGION_COUNTRY_CODES } from '../countries/regions';
import { JobProviderError } from '../errors/job-errors';
import { DEFAULT_FEED_FAILURE_TTL_MS } from './feed-cache';
import {
  DEFAULT_REMOTEOK_FEED_TTL_MS,
  REMOTEOK_QUERY_LOG_TTL_MS,
  RemoteOkProvider,
  fixMojibake,
  remoteOkPostedDate,
  remoteOkReach,
} from './remoteok.provider';
import { MAX_LISTING_DESCRIPTION_LENGTH } from '../postings/listing-normalizers';

// Mock axios: the real RemoteOK API is never called.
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

/**
 * A trimmed real `GET https://remoteok.com/api` response (2026-10-14): the
 * legal notice, then 15 jobs with their descriptions shortened.
 */
const FEED = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'remoteok-feed.json'), 'utf8'),
) as Array<Record<string, unknown>>;
const JOBS = FEED.slice(1);

/** One job based on the real Frontend Engineer one, with overrides. */
function job(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...JOBS[0], ...overrides };
}

/** Builds an error shaped like an AxiosError (recognized by the mocked guard). */
function axiosError(message: string, status?: number): Error {
  return Object.assign(new Error(message), {
    isAxiosError: true,
    response: status === undefined ? undefined : { status, headers: {} },
  });
}

const T0 = new Date('2026-10-14T21:00:00.000Z').getTime();

describe('RemoteOkProvider', () => {
  let provider: RemoteOkProvider;
  let mockGet: jest.Mock;
  let now: jest.SpyInstance<number, []>;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    delete process.env.REMOTEOK_FEED_TTL_MS;
    // Request spacing has its own tests; keep the rest immediate.
    process.env.REMOTEOK_MIN_INTERVAL_MS = '0';
    mockWarn.mockClear();
    mockDebug.mockClear();
    now = jest.spyOn(Date, 'now').mockReturnValue(T0);

    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );

    provider = new RemoteOkProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    now.mockRestore();
    jest.clearAllMocks();
  });

  /** Answers the feed request with `items` (the legal notice first). */
  function feed(items: unknown[] = JOBS): void {
    mockGet.mockResolvedValue({ data: [FEED[0], ...items] });
  }

  describe('configuration', () => {
    it('exposes its source, attribution and syndication terms', () => {
      expect(provider.source).toBe('remoteok');
      expect(provider.attributionName).toBe('Remote OK');
      expect(provider.syndicationAllowed).toBe(true);
    });

    it('supports the country search filter only (every job is remote)', () => {
      expect(provider.supportedSearchFilters).toEqual(['country']);
    });

    it('keeps query-log entries 1 hour and answers one page', () => {
      expect(provider.queryLogTtlMs).toBe(REMOTEOK_QUERY_LOG_TTL_MS);
      expect(REMOTEOK_QUERY_LOG_TTL_MS).toBe(60 * 60 * 1000);
      expect(provider.paging).toEqual({ pageSize: 60, maxPages: 1 });
    });

    it('calls the public API with a descriptive User-Agent and a 15 s timeout', () => {
      expect(axios.create).toHaveBeenCalledWith({
        baseURL: 'https://remoteok.com',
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

  describe('the feed', () => {
    it('reads the default feed once for every search while it is fresh', async () => {
      feed();

      await provider.search({ query: 'frontend engineer' });
      now.mockReturnValue(T0 + DEFAULT_REMOTEOK_FEED_TTL_MS - 1);
      await provider.search({ query: 'project manager' });

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockGet).toHaveBeenCalledWith('/api', {
        params: {},
        signal: undefined,
      });
    });

    it('reads it again once the 1 hour feed TTL has passed', async () => {
      expect(DEFAULT_REMOTEOK_FEED_TTL_MS).toBe(60 * 60 * 1000);
      feed();

      await provider.search({ query: 'frontend engineer' });
      now.mockReturnValue(T0 + DEFAULT_REMOTEOK_FEED_TTL_MS);
      await provider.search({ query: 'frontend engineer' });

      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['60000', 60000],
      ['0', DEFAULT_REMOTEOK_FEED_TTL_MS],
      ['soon', DEFAULT_REMOTEOK_FEED_TTL_MS],
    ])('reads the feed TTL from REMOTEOK_FEED_TTL_MS=%p', async (raw, ttl) => {
      process.env.REMOTEOK_FEED_TTL_MS = raw;
      provider = new RemoteOkProvider();
      feed();

      await provider.search({ query: 'frontend engineer' });
      now.mockReturnValue(T0 + ttl - 1);
      await provider.search({ query: 'frontend engineer' });
      expect(mockGet).toHaveBeenCalledTimes(1);

      now.mockReturnValue(T0 + ttl);
      await provider.search({ query: 'frontend engineer' });
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('skips the legal notice, items without an id or a title, and pages off remoteok.com', async () => {
      feed([
        job(),
        job({ id: undefined }),
        job({ id: 'abc' }),
        job({ position: undefined }),
        job({ position: '   ' }),
        job({ url: 'https://example.com/remote-jobs/1' }),
        job({ url: 'javascript:alert(1)' }),
        { slug: 'not-a-job' },
        null,
        'text',
      ]);

      const listings = await provider.search({ query: 'frontend engineer' });

      expect(listings.map((listing) => listing.id)).toEqual(['1137410']);
      expect(mockDebug).toHaveBeenCalledWith(
        'RemoteOK feed loaded: 1 jobs, 6 skipped',
      );
    });

    it('fails as http when the feed request fails, and is not asked again for a while', async () => {
      mockGet.mockRejectedValue(axiosError('Not Found', 404));

      const error = await provider
        .search({ query: 'frontend engineer' })
        .catch((caught: unknown) => caught);
      now.mockReturnValue(T0 + DEFAULT_FEED_FAILURE_TTL_MS - 1);
      const again = await provider
        .search({ query: 'frontend engineer' })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({ provider: 'remoteok', kind: 'http' });
      expect(again).toMatchObject({ provider: 'remoteok', kind: 'http' });
      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('RemoteOK: feed "default" failed to load'),
      );
    });

    it('fails when the body is not an array', async () => {
      mockGet.mockResolvedValue({ data: { legal: 'notice' } });

      const error = (await provider
        .search({ query: 'frontend engineer' })
        .catch((caught: unknown) => caught)) as JobProviderError;

      expect(error).toMatchObject({ provider: 'remoteok', kind: 'http' });
      expect(error.cause).toMatchObject({ kind: 'invalid_response' });
      expect(mockWarn).toHaveBeenCalledWith(
        'RemoteOK API returned unexpected response structure',
      );
    });

    it.each([
      ['has only the legal notice', [], 'RemoteOK feed has no job items'],
      [
        'has no job that can be read',
        [job({ position: ' ' }), job({ url: 'https://example.com/jobs/1' })],
        'RemoteOK feed: none of its 2 jobs could be read',
      ],
    ])(
      'fails, not answering nothing, when the feed %s',
      async (_case, items, reason) => {
        feed(items);

        const error = (await provider
          .search({ query: 'frontend engineer' })
          .catch((caught: unknown) => caught)) as JobProviderError;

        expect(error).toMatchObject({ provider: 'remoteok', kind: 'http' });
        expect(error.cause).toMatchObject({
          kind: 'invalid_response',
          message: reason,
        });
        expect(mockWarn).toHaveBeenCalledWith(
          expect.stringContaining(
            `RemoteOK: feed "default" failed to load (${reason})`,
          ),
        );
      },
    );
  });

  describe('search', () => {
    beforeEach(() => feed());

    it('matches the query against titles and tags, newest first', async () => {
      const frontend = await provider.search({ query: 'frontend' });
      const fullStack = await provider.search({ query: 'full stack' });
      const react = await provider.search({ query: 'react developer' });

      // 1137062 ("DESARROLLADOR FULL STACK") has the tag "front end".
      expect(frontend.map((listing) => listing.id)).toEqual([
        '1137410',
        '1137062',
      ]);
      expect(fullStack.map((listing) => listing.id)).toEqual([
        '1137475',
        '1137062',
      ]);
      expect(react.map((listing) => listing.id)).toEqual(['1137475']);
    });

    it('matches nothing for a query no title or tag holds', async () => {
      await expect(provider.search({ query: 'astronaut' })).resolves.toEqual(
        [],
      );
    });

    it('keeps the jobs open to the filter country', async () => {
      const mexico = await provider.search({
        query: 'manager',
        filters: { country: 'MX' },
      });
      const argentina = await provider.search({
        query: 'manager',
        filters: { country: 'AR' },
      });

      // Restricted to Mexico (1137482, 1137406), worldwide (1137466) and
      // unknown (1137510) reach.
      expect(mexico.map((listing) => listing.id).sort()).toEqual([
        '1137406',
        '1137466',
        '1137482',
        '1137510',
      ]);
      expect(argentina.map((listing) => listing.id).sort()).toEqual([
        '1137466',
        '1137510',
      ]);
    });

    it('hands out copies of the cached listings', async () => {
      const [first] = await provider.search({ query: 'frontend engineer' });
      first.title = 'Changed';

      const [second] = await provider.search({ query: 'frontend engineer' });

      expect(second.title).toBe('Frontend Engineer');
    });
  });

  describe('mapping the saved real feed', () => {
    beforeEach(() => feed());

    /** Every listing of the feed, by id ("manager" alone would miss some). */
    async function allListings() {
      const queries = [
        'engineer',
        'manager',
        'specialist',
        'representative',
        'assistant',
        'director',
        'desarrollador',
        'telefondienst',
        'lead',
        'head',
        'designer',
        'developer',
      ];
      const byId = new Map<string, JobListing>();
      for (const query of queries) {
        for (const listing of await provider.search({ query })) {
          byId.set(listing.id, listing);
        }
      }
      return byId;
    }

    it('maps every job of the feed', async () => {
      const byId = await allListings();

      expect([...byId.keys()].sort()).toEqual(
        JOBS.map((raw) => raw.id as string).sort(),
      );
      for (const listing of byId.values()) {
        expect(listing).toMatchObject({ source: 'remoteok', isRemote: true });
        expect(listing.url).toMatch(/^https:\/\/remoteOK\.com\/remote-jobs\//);
        expect(listing.salaryCurrency).toBeUndefined();
      }
    });

    it('maps a job restricted to one country', async () => {
      const [listing] = await provider.search({ query: 'frontend engineer' });

      expect(listing).toEqual({
        id: '1137410',
        title: 'Frontend Engineer',
        company: 'Bjak',
        description: expect.stringContaining('About ActAI'),
        url: 'https://remoteOK.com/remote-jobs/remote-frontend-engineer-bjak-1137410',
        location: 'Remote: Ireland',
        isRemote: true,
        salaryMin: undefined,
        salaryMax: undefined,
        postedDate: new Date('2026-09-20T00:00:25+00:00'),
        locationRestrictions: ['IE'],
        remoteScope: 'restricted',
        source: 'remoteok',
      });
    });

    it('reads who may apply from the location text', async () => {
      const byId = await allListings();
      const reach = (id: string) => {
        const listing = byId.get(id);
        return [
          listing?.remoteScope,
          listing?.locationRestrictions,
          listing?.location,
        ];
      };

      expect(reach('1137466')).toEqual(['worldwide', [], 'Remote, worldwide']);
      expect(reach('1137475')).toEqual(['unknown', [], 'Remote']);
      expect(reach('1137510')).toEqual(['unknown', [], 'Remote']);
      expect(reach('1137434')).toEqual(['unknown', [], 'Remote']);
      expect(reach('1137469')).toEqual(['unknown', [], 'Remote']);
      expect(reach('1137482')).toEqual([
        'restricted',
        ['MX'],
        'Remote: Mexico',
      ]);
      expect(reach('1137406')).toEqual([
        'restricted',
        ['MX'],
        'Remote: Mexico',
      ]);
      expect(reach('1136950')).toEqual([
        'restricted',
        ['US'],
        'Remote: United States',
      ]);
      expect(reach('1136210')).toEqual([
        'restricted',
        ['US'],
        'Remote: United States',
      ]);
      expect(reach('1136379')).toEqual([
        'restricted',
        ['GB'],
        'Remote: United Kingdom',
      ]);
      expect(reach('1137156')).toEqual([
        'restricted',
        ['CA'],
        'Remote: Canada',
      ]);
      expect(reach('1136568')).toEqual([
        'restricted',
        [...REGION_COUNTRY_CODES.latam],
        'Remote: LATAM',
      ]);
    });

    it('undoes the mojibake of titles and descriptions', async () => {
      const byId = await allListings();

      expect(byId.get('1137469')?.title).toBe(
        'Telefondienst für Tierarztpraxis Neuruppin o',
      );
      expect(byId.get('1137469')?.description).toContain(
        'tatkräftige Unterstützung',
      );
      // A long dash, sent as the three bytes of its UTF-8 read as Latin-1.
      expect(byId.get('1137155')?.title).toMatch(
        /^Oracle Fusion Cloud Lead \S Logistics & Supply Chain Management$/,
      );
      expect(byId.get('1137062')?.description).toContain(
        'Desarrollador/a Full Stack – Python / Angular / Go',
      );
      for (const listing of byId.values()) {
        expect(`${listing.title} ${listing.description}`).not.toMatch(
          /[\u00c2\u00c3][\u0080-\u00bf]/,
        );
      }
    });

    it('turns the HTML descriptions into plain text', async () => {
      const byId = await allListings();

      for (const listing of byId.values()) {
        expect(listing.description).not.toMatch(/<[a-z/][^>]*>/i);
        expect(listing.description).not.toMatch(/&(amp|nbsp|lt|gt|#\d+);/);
        expect(listing.description.length).toBeGreaterThan(100);
        expect(listing.description.length).toBeLessThanOrEqual(
          MAX_LISTING_DESCRIPTION_LENGTH,
        );
      }
    });

    it('keeps salaries above 0 as a year, without a currency', async () => {
      const byId = await allListings();

      expect(byId.get('1137475')).toMatchObject({
        salaryMin: 80000,
        salaryMax: 200000,
        salaryPeriod: 'year',
      });
      expect(byId.get('1137155')).toMatchObject({
        salaryMin: 30,
        salaryMax: 36,
        salaryPeriod: 'year',
      });
      expect(byId.get('1137410')?.salaryPeriod).toBeUndefined();
      expect(byId.get('1137410')?.salaryMin).toBeUndefined();
    });
  });

  describe('field rules', () => {
    /** The one listing of a feed of `job(overrides)`, on a fresh feed cache. */
    async function mapOne(overrides: Record<string, unknown>) {
      provider = new RemoteOkProvider();
      feed([job(overrides)]);
      const [listing] = await provider.search({ query: 'frontend engineer' });
      return listing;
    }

    it('keeps only the salary amounts above 0', async () => {
      expect(
        await mapOne({ salary_min: 0, salary_max: 90000.4 }),
      ).toMatchObject({
        salaryMin: undefined,
        salaryMax: 90000,
        salaryPeriod: 'year',
      });
      expect(
        await mapOne({ salary_min: -5, salary_max: '120000' }),
      ).toMatchObject({ salaryMin: undefined, salaryMax: undefined });
    });

    it('trims the company, with a fallback', async () => {
      expect((await mapOne({ company: '  Bjak ' })).company).toBe('Bjak');
      expect((await mapOne({ company: null })).company).toBe('Unknown Company');
    });

    it('falls back to a placeholder description', async () => {
      expect((await mapOne({ description: '' })).description).toBe(
        'No description available.',
      );
    });

    it('accepts a numeric id', async () => {
      expect((await mapOne({ id: 1137410 })).id).toBe('1137410');
    });
  });
});

describe('fixMojibake', () => {
  it.each([
    ['Ciudad de MÃ©xico, Mexico', 'Ciudad de México, Mexico'],
    ['fÃ¼r', 'für'],
    ['Cloud Lead \u00e2\u0080\u0093 Logistics', 'Cloud Lead \u2013 Logistics'],
    ['Position Summary\u00c2\u00a0', 'Position Summary\u00a0'],
  ])('repairs %p', (text, expected) => {
    expect(fixMojibake(text)).toBe(expected);
  });

  it.each([
    'Frontend Engineer',
    'SÃO PAULO',
    'Ciudad de México',
    'MÃ©xico, 東京',
    '',
  ])('leaves %p as it is', (text) => {
    expect(fixMojibake(text)).toBe(text);
  });
});

describe('remoteOkReach', () => {
  it.each([
    ['', 'unknown', [], 'Remote'],
    ['Remote', 'unknown', [], 'Remote'],
    ['Remoto', 'unknown', [], 'Remote'],
    ['Boston', 'unknown', [], 'Remote'],
    ['Select USA Remote Locations', 'unknown', [], 'Remote'],
    ['Worldwide', 'worldwide', [], 'Remote, worldwide'],
    ['Remote - Anywhere', 'worldwide', [], 'Remote, worldwide'],
    ['Global', 'worldwide', [], 'Remote, worldwide'],
    ['Remote - US', 'restricted', ['US'], 'Remote: United States'],
    ['US', 'restricted', ['US'], 'Remote: United States'],
    ['Remote UK', 'restricted', ['GB'], 'Remote: United Kingdom'],
    ['Germany', 'restricted', ['DE'], 'Remote: Germany'],
    ['Mexico City, Mexico - Remote', 'restricted', ['MX'], 'Remote: Mexico'],
    [
      'Canada / USA',
      'restricted',
      ['CA', 'US'],
      'Remote: Canada, United States',
    ],
    [
      'Spain; Portugal | France',
      'restricted',
      ['ES', 'FR', 'PT'],
      'Remote: France, Portugal, Spain',
    ],
    ['SIHO - Columbus, IN', 'unknown', [], 'Remote'],
    ['Little Rock, AR', 'unknown', [], 'Remote'],
    ['Vancouver, BC, Canada', 'restricted', ['CA'], 'Remote: Canada'],
    ['Georgia', 'restricted', ['GE'], 'Remote: Georgia'],
    ['Remote - Georgia', 'restricted', ['GE'], 'Remote: Georgia'],
    ['Tbilisi, Georgia', 'restricted', ['GE'], 'Remote: Georgia'],
    ['Atlanta, Georgia', 'unknown', [], 'Remote'],
    ['Atlanta, Georgia, USA', 'restricted', ['US'], 'Remote: United States'],
    // The US state; "US" after a place is read as a state code here.
    ['Georgia, US', 'unknown', [], 'Remote'],
    ['Georgia, United States', 'restricted', ['US'], 'Remote: United States'],
  ])('reads %p', (location, scope, codes, line) => {
    expect(remoteOkReach(location)).toEqual({
      remoteScope: scope,
      locationRestrictions: codes,
      location: line,
    });
  });

  it('expands a region and keeps the named words on the line', () => {
    expect(remoteOkReach('LATAM, Canada')).toEqual({
      remoteScope: 'restricted',
      locationRestrictions: [...REGION_COUNTRY_CODES.latam, 'CA'].sort(),
      location: 'Remote: LATAM, Canada',
    });
  });

  it('reads anything but a string as unknown', () => {
    expect(remoteOkReach(null)).toEqual({
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: 'Remote',
    });
  });
});

describe('remoteOkPostedDate', () => {
  it('reads date, else epoch seconds, else an invalid date', () => {
    expect(remoteOkPostedDate('2026-10-13T08:00:11+00:00', 1)).toEqual(
      new Date('2026-10-13T08:00:11Z'),
    );
    expect(remoteOkPostedDate('not a date', 1791878411)).toEqual(
      new Date(1791878411 * 1000),
    );
    expect(remoteOkPostedDate(undefined, 1791878411)).toEqual(
      new Date(1791878411 * 1000),
    );
    expect(remoteOkPostedDate(undefined, '1791878411').getTime()).toBeNaN();
    expect(remoteOkPostedDate('', 0).getTime()).toBeNaN();
  });
});
