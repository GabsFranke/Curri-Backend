import axios from 'axios';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BING_JOBS_PAGING, BingJobsProvider } from './bing-jobs.provider';
import {
  GLASSDOOR_DOMAINS,
  GLASSDOOR_LIMIT,
  GlassdoorProvider,
} from './glassdoor.provider';
import { GOOGLE_JOBS_PAGING, GoogleJobsProvider } from './google-jobs.provider';
import { INDEED_PAGING, IndeedProvider } from './indeed.provider';
import { LINKEDIN_PAGING, LinkedInProvider } from './linkedin.provider';
import { MONSTER_PAGING, MonsterProvider } from './monster.provider';
import { OpenWebNinjaProvider } from './openwebninja.provider';
import { ZipRecruiterProvider } from './ziprecruiter.provider';

// Mock axios: OpenWeb Ninja is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

const NOW = Date.parse('2026-10-20T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(join(__dirname, '..', 'fixtures', `${name}.json`), 'utf8'),
  ) as unknown;
}

/**
 * A real Glassdoor search (2026-10-20, US): a remote job, an on-site one
 * with an estimated salary, and a remote one paid by the hour.
 */
const GLASSDOOR_US = fixture('openwebninja-glassdoor-us') as {
  data: { jobs: Array<Record<string, unknown>> };
};

/**
 * A real Google Jobs search (2026-10-20, US): each `job_id` decodes to
 * `<docid>:<token>`, and `job_uid` is the docid.
 */
const GOOGLE_US = fixture('openwebninja-google-us') as {
  data: Array<Record<string, unknown>>;
};

/**
 * ZipRecruiter's documented search example, as a search card returns it
 * (detail-only fields null): live US searches on 2026-10-20 returned no
 * jobs, so there is no real answer to save.
 */
const ZIPRECRUITER_US = fixture('openwebninja-ziprecruiter-us') as {
  data: Array<Record<string, unknown>>;
};

const EMPTY = { status: 'OK', request_id: 'r', parameters: {}, data: [] };

/** Glassdoor's answer of a search that matched nothing. */
const GLASSDOOR_EMPTY = {
  ...EMPTY,
  data: { total_count: 0, jobs: [], cursor: null },
};

describe('OpenWeb Ninja sources', () => {
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.OPENWEBNINJA_API_KEY = 'ak_test-key';
    process.env.OPENWEBNINJA_MIN_INTERVAL_MS = '0';
    delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
    jest.useFakeTimers({ now: NOW });
    mockGet = jest.fn().mockResolvedValue({ data: EMPTY });
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  /** The path and query parameters of the last GET. */
  const lastRequest = () => {
    const [path, config] = mockGet.mock.calls.at(-1) as [
      string,
      { params: Record<string, string> },
    ];
    return { path, params: config.params };
  };

  /** The request one search makes. */
  async function requestOf(
    provider: OpenWebNinjaProvider,
    filters?: { country?: string; remote?: boolean },
  ) {
    await provider.search(
      filters
        ? { query: 'data engineer', filters }
        : { query: 'data engineer' },
    );
    return lastRequest();
  }

  it.each([
    ['indeed', IndeedProvider],
    ['linkedin', LinkedInProvider],
    ['googlejobs', GoogleJobsProvider],
    ['bing', BingJobsProvider],
    ['monster', MonsterProvider],
    ['ziprecruiter', ZipRecruiterProvider],
    ['glassdoor', GlassdoorProvider],
  ])(
    '%s is a metered, unsyndicated source with the country and remote filters',
    (source, Provider) => {
      const provider = new Provider();

      expect(provider.source).toBe(source);
      expect(provider.metered).toBe(true);
      expect(provider.publicBoard).toBe(false);
      expect(provider.syndicationAllowed).toBe(false);
      expect(provider.supportedSearchFilters).toEqual(['country', 'remote']);
    },
  );

  it.each([
    ['indeed', IndeedProvider],
    ['linkedin', LinkedInProvider],
    ['googlejobs', GoogleJobsProvider],
    ['bing', BingJobsProvider],
    ['monster', MonsterProvider],
    ['ziprecruiter', ZipRecruiterProvider],
  ])(
    'restricts a remote %s job with no job_country to the searched country',
    async (_source, Provider) => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [
            {
              job_id: 'remote-1',
              job_title: 'Data engineer',
              employer_name: 'Acme',
              job_apply_link: 'https://example.com/jobs/remote-1',
              job_is_remote: true,
              job_location: 'Anywhere, Ontario',
              job_country: null,
            },
          ],
        },
      });

      const [listing] = await new Provider().search({
        query: 'data engineer',
        filters: { country: 'CA' },
      });

      expect(listing).toMatchObject({
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['CA'],
      });
    },
  );

  it('reads as many pages as fit the 60 s of a search run at the measured speeds', () => {
    expect(new IndeedProvider().paging).toBe(INDEED_PAGING);
    expect(new LinkedInProvider().paging).toBe(LINKEDIN_PAGING);
    expect(new MonsterProvider().paging).toBe(MONSTER_PAGING);
    expect(new GoogleJobsProvider().paging).toBe(GOOGLE_JOBS_PAGING);
    expect(new BingJobsProvider().paging).toBe(BING_JOBS_PAGING);
    expect(
      [
        INDEED_PAGING,
        LINKEDIN_PAGING,
        MONSTER_PAGING,
        GOOGLE_JOBS_PAGING,
        BING_JOBS_PAGING,
      ].map(({ maxPages }) => maxPages),
    ).toEqual([3, 3, 3, 2, 2]);
  });

  describe('Indeed', () => {
    it('searches the Location market in its market language, remote via work_from_home', async () => {
      expect(
        await requestOf(new IndeedProvider(), { country: 'IN', remote: true }),
      ).toEqual({
        path: '/realtime-indeed-data/search',
        params: {
          query: 'data engineer',
          page: '1',
          date_posted: 'month',
          country: 'in',
          language: 'en',
          work_from_home: 'true',
        },
      });
      expect(
        (await requestOf(new IndeedProvider(), { country: 'DE' })).params,
      ).toMatchObject({ country: 'de', language: 'de' });
    });

    it('sends no country without a Location', async () => {
      expect((await requestOf(new IndeedProvider())).params).toEqual({
        query: 'data engineer',
        page: '1',
        date_posted: 'month',
      });
    });
  });

  describe('LinkedIn', () => {
    it('places the search with the Location name and code, remote via remote_jobs_only', async () => {
      expect(
        await requestOf(new LinkedInProvider(), {
          country: 'BR',
          remote: true,
        }),
      ).toEqual({
        path: '/realtime-linkedin-data/search',
        params: {
          query: 'data engineer',
          page: '1',
          date_posted: 'month',
          location: 'Brazil',
          country: 'br',
          remote_jobs_only: 'true',
        },
      });
    });

    it('uses plain country names', async () => {
      expect(
        (await requestOf(new LinkedInProvider(), { country: 'KN' })).params
          .location,
      ).toBe('Saint Kitts and Nevis');
    });
  });

  describe('Google Jobs', () => {
    it('puts the Location in the query and sends its code and market language', async () => {
      expect(
        await requestOf(new GoogleJobsProvider(), {
          country: 'CH',
          remote: true,
        }),
      ).toEqual({
        path: '/realtime-jobs-data/google-jobs/search',
        params: {
          query: 'data engineer in Switzerland',
          page: '1',
          date_posted: 'month',
          country: 'ch',
          language: 'de',
          work_from_home: 'true',
        },
      });
    });

    it('sends the query alone without a Location', async () => {
      expect((await requestOf(new GoogleJobsProvider())).params).toEqual({
        query: 'data engineer',
        page: '1',
        date_posted: 'month',
      });
    });

    it("keys each job on Google's docid, its job_uid", async () => {
      mockGet.mockResolvedValue({ data: GOOGLE_US });

      const listings = await new GoogleJobsProvider().search({
        query: 'react developer',
      });

      expect(listings.map((listing) => listing.id)).toEqual([
        'u-eJWbfXN7e3apCFAAAAAA==',
        'EZsLTabIJRwQxkeMAAAAAA==',
        'UMkdfPNNA8QMWR7iAAAAAA==',
      ]);
    });

    it.each([
      ['with', (job: Record<string, unknown>) => job],
      [
        'without',
        (job: Record<string, unknown>) => ({ ...job, job_uid: undefined }),
      ],
    ])(
      'gives a job found again under another token the same id, %s job_uid',
      async (_, keepUid) => {
        const [job] = GOOGLE_US.data;
        const docid = 'u-eJWbfXN7e3apCFAAAAAA==';
        const idUnder = async (token: string) => {
          const jobId = Buffer.from(`${docid}:${token}`).toString('base64');
          mockGet.mockResolvedValueOnce({
            data: { ...GOOGLE_US, data: [keepUid({ ...job, job_id: jobId })] },
          });
          const [listing] = await new GoogleJobsProvider().search({
            query: 'react developer',
          });
          return listing.id;
        };

        expect(await idUnder('EswBCowBQUppVDR0SWYx')).toBe(docid);
        expect(await idUnder('EswBCowBQUppVDR0S0Zs')).toBe(docid);
      },
    );
  });

  describe('Bing Jobs', () => {
    it('sends the Location name, code and market language', async () => {
      expect(
        await requestOf(new BingJobsProvider(), {
          country: 'JP',
          remote: true,
        }),
      ).toEqual({
        path: '/realtime-jobs-data/bing/search',
        params: {
          query: 'data engineer',
          page: '1',
          date_posted: 'month',
          location: 'Japan',
          country: 'jp',
          language: 'ja',
          work_from_home: 'true',
        },
      });
    });
  });

  describe('Monster', () => {
    it('searches the Location country-wide, remote via remote_jobs_only', async () => {
      expect(
        await requestOf(new MonsterProvider(), { country: 'GB', remote: true }),
      ).toEqual({
        path: '/realtime-jobs-data/monster/search',
        params: {
          query: 'data engineer',
          page: '1',
          date_posted: 'month',
          country: 'gb',
          remote_jobs_only: 'true',
        },
      });
    });
  });

  describe('ZipRecruiter', () => {
    it('searches the US and Canada, one request a search', async () => {
      const provider = new ZipRecruiterProvider();

      expect(provider.paging).toBeUndefined();
      expect(
        await requestOf(provider, { country: 'CA', remote: true }),
      ).toEqual({
        path: '/realtime-jobs-data/ziprecruiter/search',
        params: {
          query: 'data engineer',
          page: '1',
          date_posted: 'month',
          country: 'ca',
          remote_jobs_only: 'true',
        },
      });
    });

    it('declines every other Location, sending nothing', async () => {
      const provider = new ZipRecruiterProvider();
      const inFrance = { query: 'data engineer', filters: { country: 'FR' } };

      expect(provider.canSearch(inFrance)).toBe(false);
      expect(
        provider.canSearch({ query: 'x', filters: { country: 'US' } }),
      ).toBe(true);
      expect(provider.canSearch({ query: 'x' })).toBe(true);
      await expect(provider.searchPage(inFrance, { page: 1 })).resolves.toEqual(
        { listings: [], hasMore: false },
      );
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('keeps the teaser as an excerpt and drops an estimated salary', async () => {
      mockGet.mockResolvedValueOnce({ data: ZIPRECRUITER_US });

      const [listing] = await new ZipRecruiterProvider().search({
        query: 'ai engineer',
        filters: { country: 'US' },
      });

      expect(listing).toMatchObject({
        id: 'emlwcmVjcnVpdGVyOjkzNjIxNWNiNTAzZDhiZTI',
        title: 'Senior AI Engineer (AI Foundations)',
        company: 'Capital One',
        description: expect.stringMatching(
          /^Senior AI Engineer \(AI Foundations\) Overview: At Capital One/,
        ),
        descriptionComplete: false,
        location: 'Manhattan, NY',
        country: 'US',
        employmentType: 'FULLTIME',
        source: 'ziprecruiter',
      });
      expect(listing).not.toHaveProperty('salaryMin');
      expect(listing).not.toHaveProperty('salaryCurrency');
    });

    it('keeps a stated salary and a full description when the card has them', async () => {
      const [card] = ZIPRECRUITER_US.data;
      mockGet.mockResolvedValueOnce({
        data: {
          ...ZIPRECRUITER_US,
          data: [
            {
              ...card,
              job_description: 'The full text of the posting.',
              ziprecruiter_salary_is_estimated: false,
            },
          ],
        },
      });

      const [listing] = await new ZipRecruiterProvider().search({
        query: 'ai engineer',
      });

      expect(listing).toMatchObject({
        description: 'The full text of the posting.',
        salaryMin: 134_400,
        salaryMax: 177_100,
        salaryCurrency: 'USD',
      });
      expect(listing).not.toHaveProperty('descriptionComplete');
    });
  });

  describe('Glassdoor', () => {
    beforeEach(() => {
      mockGet.mockResolvedValue({ data: GLASSDOOR_EMPTY });
    });

    it('searches the Location on its Glassdoor site, in one request of 30 jobs', async () => {
      const provider = new GlassdoorProvider();

      expect(provider.paging).toBeUndefined();
      expect(GLASSDOOR_LIMIT).toBe(30);
      expect(
        await requestOf(provider, { country: 'CH', remote: true }),
      ).toEqual({
        path: '/realtime-jobs-data/glassdoor/job-search',
        params: {
          query: 'data engineer',
          location: 'Switzerland',
          location_type: 'COUNTRY',
          domain: 'de.glassdoor.ch',
          limit: '30',
          date_posted: 'month',
          remote_only: 'true',
        },
      });
    });

    it('uses www.glassdoor.com for a country without its own site, and the US without a Location', async () => {
      expect(GLASSDOOR_DOMAINS.KE).toBeUndefined();
      expect(
        (await requestOf(new GlassdoorProvider(), { country: 'KE' })).params,
      ).toMatchObject({ location: 'Kenya', domain: 'www.glassdoor.com' });
      expect((await requestOf(new GlassdoorProvider())).params).toMatchObject({
        location: 'United States',
        domain: 'www.glassdoor.com',
      });
    });

    it('maps the US jobs: no description, remote by location, employer salaries only', async () => {
      mockGet.mockResolvedValueOnce({ data: GLASSDOOR_US });

      const page = await new GlassdoorProvider().searchPage(
        { query: 'react developer', filters: { country: 'US' } },
        { page: 1 },
      );
      const [remote, onSite, hourly] = page.listings;
      const today = Date.parse('2026-10-20T00:00:00Z');

      expect(page.hasMore).toBe(false);
      expect(remote).toEqual({
        id: '1010287573149',
        title: 'Software Developer III for Information Services',
        company: 'Liberty University',
        description: 'No description available.',
        descriptionComplete: false,
        url: 'https://www.glassdoor.com/job-listing/software-developer-iii-for-information-services-liberty-university-JV_KO0,47_KE48,66.htm?jl=1010287573149',
        location: 'Remote',
        isRemote: true,
        remoteScope: 'restricted',
        locationRestrictions: ['US'],
        postedDate: new Date(today - 13 * DAY),
        salaryMin: 95_000,
        salaryMax: 115_000,
        salaryPeriod: 'year',
        salaryCurrency: 'USD',
        source: 'glassdoor',
      });
      expect(onSite).toMatchObject({
        location: 'Campbell, CA',
        isRemote: false,
        country: 'US',
      });
      expect(onSite).not.toHaveProperty('salaryMin');
      expect(hourly).toMatchObject({
        salaryMin: 99_840,
        salaryMax: 120_640,
        salaryPeriod: 'hour',
      });
      expect(page.newestPostedAt).toEqual(new Date(today - 11 * DAY));
    });

    it('reads every job of a remote search as remote', async () => {
      mockGet.mockResolvedValueOnce({ data: GLASSDOOR_US });

      const listings = await new GlassdoorProvider().search({
        query: 'react developer',
        filters: { country: 'US', remote: true },
      });

      expect(listings.map((listing) => listing.isRemote)).toEqual([
        true,
        true,
        true,
      ]);
      expect(listings[1]).not.toHaveProperty('country');
    });

    it('leaves the reach of a remote job unknown for a search with no Location', async () => {
      mockGet.mockResolvedValueOnce({ data: GLASSDOOR_US });

      const [remote] = await new GlassdoorProvider().search({
        query: 'react developer',
      });

      expect(remote).toMatchObject({ isRemote: true, remoteScope: 'unknown' });
      expect(remote).not.toHaveProperty('locationRestrictions');
    });

    it('fails invalid_response when data.jobs is missing', async () => {
      mockGet.mockResolvedValueOnce({ data: { status: 'OK', data: [] } });

      await expect(
        new GlassdoorProvider().search({ query: 'react developer' }),
      ).rejects.toMatchObject({ kind: 'invalid_response' });
    });
  });
});
