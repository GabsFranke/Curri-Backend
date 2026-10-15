/**
 * Real-database checks of the board index search: the search SQL returns
 * exactly what the live feed search (`searchFeeds`: `matchesSearch` and
 * the remote and country filters) accepts of the jobs a search may show;
 * a listing from the index equals today's live mapping of the same job;
 * the warm switch picks the index or the live path; a search through
 * `JobSearchService.fetchPostings` creates the posting of an indexed job;
 * and on 300,000 rows the query walks no old row for a common word and
 * uses the words index for a rare one (row counts, not times).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/boards --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board, job, posting, query log and site row it writes is under
 * site names (and posting sources) of its own, and is deleted afterwards;
 * it takes a lease of its own name. No job board is called.
 */
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type {
  ProviderPage,
  ProviderPageOptions,
} from '../../interfaces/job-provider.interface';
import type {
  JobListing,
  RemoteScope,
  SearchQuery,
} from '../../types/job.types';
import { ExchangeRatesService } from '../currency/exchange-rates.service';
import { jobContentHash } from '../extraction/requirement-extractor.service';
import { JobPostingsService } from '../postings/job-postings.service';
import { ProviderQueryLogService } from '../postings/provider-query-log.service';
import { ashbyJobListing } from '../providers/ats/ashby.mapping';
import {
  greenhouseJobListing,
  type GreenhouseJob,
} from '../providers/ats/greenhouse.mapping';
import { leverPostingListing } from '../providers/ats/lever.mapping';
import {
  smartRecruitersPostingDetail,
  smartRecruitersRemoteListing,
  type SmartRecruitersPosting,
} from '../providers/ats/smartrecruiters.mapping';
import { DeduplicationService } from '../providers/deduplication.service';
import { FeedCache } from '../providers/feed-cache';
import { type FeedJob, searchFeeds } from '../providers/feed-provider.util';
import { searchWords } from '../providers/feed-search.util';
import { ProviderRegistry } from '../providers/provider-registry';
import { JobSearchService } from '../services/job-search.service';
import { BackgroundLeaseService } from './background-lease.service';
import { buildBoardSearchQuery } from './board-index.query';
import { BoardIndexProvider } from './board-index.provider';
import { BoardIndexSearchService } from './board-index-search.service';
import { BoardJobsStore } from './board-jobs.store';
import { BoardRegistryService } from './board-registry.service';
import type { BoardSite } from './board-sites';
import { BoardWriteQueue } from './board-write-queue';
import { AshbyReader } from './readers/ashby.reader';
import type { BoardIndexClients } from './readers/board-index-clients';
import type { BoardJobInput, BoardRead } from './readers/board-reader';
import { GreenhouseReader } from './readers/greenhouse.reader';
import { LeverReader } from './readers/lever.reader';
import { SmartRecruitersReader } from './readers/smartrecruiters.reader';

jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

jest.setTimeout(600_000);

const DB_URL = process.env.JOBS_BOARDS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARDS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
/** Every site name (and posting source) this file writes starts with it. */
const SITE_PREFIX = `zz-index-test-${RUN}`;
const LEASE_NAME = `board-index-search-test-${RUN}`;
const DAY = 24 * 60 * 60 * 1000;
let siteCount = 0;

/** A site of its own for one test. */
function newSite(): BoardSite {
  siteCount += 1;
  return `${SITE_PREFIX}-${siteCount}` as BoardSite;
}

/** A lease service on its own row, as one process of the job. */
class TestLease extends BackgroundLeaseService {
  protected readonly leaseName = LEASE_NAME;
}

/** A board provider of a test site whose live path is a mock. */
class SiteProvider extends BoardIndexProvider {
  readonly live: jest.Mock<Promise<ProviderPage>, [SearchQuery, unknown]>;

  constructor(
    readonly source: BoardSite,
    index: BoardIndexSearchService,
    livePage: ProviderPage = { listings: [], hasMore: false },
  ) {
    super(index);
    this.live = jest.fn<Promise<ProviderPage>, [SearchQuery, unknown]>(() =>
      Promise.resolve(livePage),
    );
  }

  protected liveSearchPage(
    query: SearchQuery,
    options: ProviderPageOptions,
  ): Promise<ProviderPage> {
    return this.live(query, options);
  }
}

const silentLogger = {
  log: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
  verbose: jest.fn(),
} as unknown as LoggerService;

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      join(__dirname, '..', 'providers', 'fixtures', `${name}.json`),
      'utf8',
    ),
  ) as T;
}

/** One job as a test writes it. */
interface JobSpec {
  id: string;
  title: string;
  /** Remote reach; on-site when absent. */
  remote?: { scope: RemoteScope; codes?: string[] };
  /** On-site country. */
  country?: string;
  /** null: undated. */
  postedAt: Date | null;
  /** null: not described yet. */
  description?: string | null;
  company?: string;
  details?: Partial<JobListing>;
}

/** The listing a reader would map `spec` to (the company as its feed gives it). */
function specListing(spec: JobSpec, source: string): JobListing {
  return {
    ...spec.details,
    id: spec.id,
    title: spec.title,
    company: spec.company ?? '',
    description: '',
    url: `https://jobs.example/${spec.id}`,
    location: spec.remote ? 'Remote' : (spec.country ?? ''),
    isRemote: spec.remote !== undefined,
    remoteScope: spec.remote?.scope,
    locationRestrictions: spec.remote ? (spec.remote.codes ?? []) : undefined,
    country: spec.remote ? undefined : spec.country,
    postedDate: spec.postedAt ?? new Date(Number.NaN),
    source,
  };
}

function readOf(specs: JobSpec[], source: string): BoardRead {
  const jobs: BoardJobInput[] = specs.map((spec) => ({
    listing: specListing(spec, source),
    description:
      spec.description === undefined
        ? `The text of ${spec.title}.`
        : spec.description,
    sourceUpdatedAt: null,
    officeNames: [],
  }));
  return {
    status: 'ok',
    listedIds: jobs.map((job) => job.listing.id),
    jobs,
  };
}

/** Every node of an `EXPLAIN (FORMAT JSON)` plan. */
function planNodes(
  node: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const children = (node.Plans as Array<Record<string, unknown>>) ?? [];
  return [node, ...children.flatMap(planNodes)];
}

describe('board index search on a real database (5899)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const asService = prisma as unknown as PrismaService;
  const registry = new BoardRegistryService(asService);
  const store = new BoardJobsStore(asService);
  const lease = new TestLease(asService);
  const queue = new BoardWriteQueue(lease);
  const savedMaxAge = process.env.JOBS_MAX_POSTING_AGE_DAYS;

  /** A board of `site`, named `companyName` by the starter list. */
  async function board(
    site: BoardSite,
    slug: string,
    companyName: string,
  ): Promise<string> {
    await prisma.$transaction((tx) =>
      registry.addBoards(tx, site, [
        { slug, origin: 'list', companyName, companyNameSource: 'list' },
      ]),
    );
    const [row] = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "user_content"."company_boards"
      WHERE site = ${site} AND slug_key = ${slug.toLowerCase()}
    `;
    return row.id;
  }

  async function write(site: BoardSite, boardId: string, read: BoardRead) {
    await queue.run((tx) =>
      store.writeBoardRead(tx, site, boardId, read, new Date()),
    );
  }

  /** The site's row in `board_index_sites`. */
  async function siteState(
    site: BoardSite,
    warmAt: Date | null,
    searchDisabled = false,
  ) {
    await prisma.$executeRaw`
      INSERT INTO "user_content"."board_index_sites"
        (site, warm_at, search_disabled, updated_at)
      VALUES (${site}, ${warmAt}::timestamptz, ${searchDisabled},
              now() AT TIME ZONE 'UTC')
    `;
  }

  beforeAll(async () => {
    expect(await lease.acquire(`run-${RUN}`)).not.toBeNull();
  });

  afterEach(() => {
    if (savedMaxAge === undefined) {
      delete process.env.JOBS_MAX_POSTING_AGE_DAYS;
    } else {
      process.env.JOBS_MAX_POSTING_AGE_DAYS = savedMaxAge;
    }
  });

  afterAll(async () => {
    const like = `${SITE_PREFIX}%`;
    // Cascades to the boards' jobs.
    await prisma.$executeRaw`
      DELETE FROM "user_content"."company_boards" WHERE site LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."board_index_sites" WHERE site LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."provider_query_fetches" WHERE source LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."job_postings" WHERE source LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."background_leases" WHERE name = ${LEASE_NAME}
    `;
    await prisma.$disconnect();
  });

  describe('the search SQL', () => {
    it('returns exactly what the live feed search accepts of the jobs a search may show', async () => {
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '30';
      const site = newSite();
      const now = Date.now();
      const ago = (days: number) => new Date(now - days * DAY);
      const shown: JobSpec[] = [
        {
          id: 'fe-remote',
          title: 'Senior Frontend Developers',
          remote: { scope: 'worldwide' },
          postedAt: ago(1),
        },
        {
          id: 'fe-ar',
          title: 'Front-End Engineer',
          country: 'AR',
          postedAt: ago(2),
        },
        {
          id: 'be-br',
          title: 'Backend Developer',
          country: 'BR',
          postedAt: ago(3),
        },
        {
          id: 'cpp-ar',
          title: 'C++ Engineer',
          remote: { scope: 'restricted', codes: ['AR'] },
          postedAt: ago(4),
        },
        {
          id: 'cs-br-cl',
          title: 'C# Developer',
          remote: { scope: 'restricted', codes: ['BR', 'CL'] },
          postedAt: ago(5),
        },
        {
          id: 'swe-restricted-nowhere',
          title: 'Software Engineer',
          remote: { scope: 'restricted', codes: [] },
          postedAt: ago(6),
        },
        {
          id: 'java-us',
          title: 'Java Developer',
          remote: { scope: 'restricted', codes: ['US'] },
          postedAt: ago(7),
        },
        {
          id: 'js-us',
          title: 'JavaScript Engineer',
          country: 'US',
          postedAt: ago(8),
        },
        {
          id: 'data-ar',
          title: 'Data Engineer',
          country: 'AR',
          postedAt: ago(9),
        },
        {
          id: 'jp',
          title: 'ソフトウェアエンジニア',
          country: 'JP',
          postedAt: ago(10),
        },
        {
          id: 'fs-undated',
          title: 'Fullstack Developer',
          remote: { scope: 'unknown' },
          postedAt: null,
        },
      ];
      const hidden: JobSpec[] = [
        {
          id: 'fs-old',
          title: 'Full Stack Engineer',
          country: 'AR',
          postedAt: ago(31),
        },
        {
          id: 'swe-undescribed',
          title: 'Software Engineers',
          country: 'AR',
          postedAt: ago(1),
          description: null,
        },
      ];
      const active = await board(site, 'acme', 'Acme');
      await write(site, active, readOf([...shown, ...hidden], site));
      const gone = await board(site, 'gone', 'Gone');
      await write(
        site,
        gone,
        readOf(
          [
            {
              id: 'fe-gone',
              title: 'Frontend Developer',
              country: 'AR',
              postedAt: ago(1),
            },
          ],
          site,
        ),
      );
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards" SET status = 'missing'
        WHERE id = ${gone}
      `;
      const index = new BoardIndexSearchService(asService);
      const feed: FeedJob[] = shown.map((spec) => ({
        listing: specListing(spec, site),
      }));

      const queries = [
        'frontend developer',
        'front end',
        'developer',
        'developers',
        'engineer',
        'c++',
        'c#',
        'java',
        'full stack',
        'software engineer',
        'data',
      ];
      const filterSets: Array<SearchQuery['filters']> = [
        undefined,
        { country: 'AR' },
        { remote: true },
        { country: 'AR', remote: true },
        { country: 'BR' },
        { country: 'us' },
      ];
      let compared = 0;
      for (const text of queries) {
        for (const filters of filterSets) {
          const query: SearchQuery = filters
            ? { query: text, filters }
            : { query: text };
          const live = await searchFeeds({
            source: site,
            label: 'live',
            keys: ['acme'],
            cache: new FeedCache<readonly FeedJob[]>({ ttlMs: 60_000 }),
            load: () => Promise.resolve(feed),
            query,
            logger: silentLogger,
          });
          const page = await index.searchPage(site, query, {
            page: 1,
            dryRunIgnoresWarmState: true,
          });

          expect({
            query,
            ids: page?.listings.map((listing) => listing.id),
          }).toEqual({
            query,
            ids: live.listings.map((listing) => listing.id),
          });
          expect(page?.hasMore).toBe(false);
          compared += live.listings.length;
        }
      }
      // The comparisons found jobs, not only empty answers.
      expect(compared).toBeGreaterThan(40);
    });
  });

  describe('row to listing', () => {
    /** The index's listing of `listing` (found by its title), with its source. */
    async function fromIndex(
      index: BoardIndexSearchService,
      site: BoardSite,
      listing: JobListing,
    ): Promise<JobListing | undefined> {
      for (let page = 1; page <= 20; page += 1) {
        const found = await index.searchPage(
          site,
          { query: listing.title },
          { page, dryRunIgnoresWarmState: true },
        );
        const hit = found?.listings.find((each) => each.id === listing.id);
        if (hit || !found?.hasMore) {
          return hit;
        }
      }
      return undefined;
    }

    /**
     * Checks that every job the reader stored, found through the index,
     * equals `live` (today's live mapping of the same job) in everything
     * but its source, which is the test site's name here (in production
     * both are the site). A title without Latin words is searchable by
     * neither path, and is left out.
     */
    async function expectParity(
      site: BoardSite,
      read: BoardRead,
      live: Map<string, JobListing>,
    ): Promise<number> {
      const index = new BoardIndexSearchService(asService);
      let checked = 0;
      for (const job of read.jobs) {
        const expected = live.get(job.listing.id);
        if (!expected || searchWords(expected.title).length === 0) {
          continue;
        }
        const found = await fromIndex(index, site, expected);

        expect(found).toBeDefined();
        expect(found!.source).toBe(site);
        expect({ ...found, source: expected.source }).toEqual(expected);
        expect(found!.postedDate.getTime()).toEqual(
          expected.postedDate.getTime(),
        );
        checked += 1;
      }
      return checked;
    }

    beforeEach(() => {
      // The fixtures were fetched on 2026-10-14; every age is shown here.
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '36500';
    });

    it('Greenhouse: equals the live mapping of every job', async () => {
      const site = newSite();
      const content = fixture<{ jobs: GreenhouseJob[] }>(
        'greenhouse-gitlab-content',
      );
      const reader = new GreenhouseReader({
        greenhouse: { get: jest.fn().mockResolvedValue(content) },
        usage: { greenhouse: { requests: 0, bytes: 0 } },
      } as unknown as BoardIndexClients);
      const boardId = await board(site, 'gitlab', 'GitLab');
      const read = await reader.readBoard(
        { id: boardId, slug: 'gitlab', status: 'pending' },
        new Map(),
      );
      await write(site, boardId, read);
      const live = new Map(
        content.jobs
          .map((job) => greenhouseJobListing(job, 'GitLab'))
          .filter((listing): listing is JobListing => listing !== null)
          .map((listing) => [listing.id, listing]),
      );

      expect(await expectParity(site, read, live)).toBeGreaterThan(200);
    });

    it('Lever: equals the live mapping of every posting', async () => {
      const site = newSite();
      const postings = fixture<Array<Record<string, unknown>>>('lever-spotify');
      const reader = new LeverReader({
        lever: { get: jest.fn().mockResolvedValue(postings) },
        leverEu: { get: jest.fn() },
        usage: { lever: { requests: 0, bytes: 0 } },
      } as unknown as BoardIndexClients);
      const boardId = await board(site, 'spotify', 'Spotify');
      const read = await reader.readBoard(
        { id: boardId, slug: 'spotify', status: 'pending' },
        new Map(),
      );
      await write(site, boardId, read);
      const live = new Map(
        postings
          .map((posting) => leverPostingListing(posting, 'Spotify'))
          .filter((listing): listing is JobListing => listing !== null)
          .map((listing) => [listing.id, listing]),
      );

      expect(await expectParity(site, read, live)).toBe(live.size);
      expect(live.size).toBeGreaterThan(0);
    });

    it('Ashby: equals the live mapping of every listed job', async () => {
      const site = newSite();
      const answer = fixture<{ jobs: Array<Record<string, unknown>> }>(
        'ashby-posthog',
      );
      const reader = new AshbyReader({
        ashby: { get: jest.fn().mockResolvedValue(answer) },
        usage: { ashby: { requests: 0, bytes: 0 } },
      } as unknown as BoardIndexClients);
      const boardId = await board(site, 'posthog', 'PostHog');
      const read = await reader.readBoard(
        { id: boardId, slug: 'posthog', status: 'pending' },
        new Map(),
      );
      await write(site, boardId, read);
      const live = new Map(
        answer.jobs
          .filter((job) => job.isListed !== false)
          .map((job) => ashbyJobListing(job, 'PostHog'))
          .filter((listing): listing is JobListing => listing !== null)
          .map((listing) => [listing.id, listing]),
      );

      expect(await expectParity(site, read, live)).toBe(live.size);
      expect(live.size).toBeGreaterThan(0);
    });

    it('SmartRecruiters: equals the live mapping of every remote posting with its detail', async () => {
      const site = newSite();
      const all = fixture<{ content: SmartRecruitersPosting[] }>(
        'smartrecruiters-servicenow-all',
      );
      const detail = smartRecruitersPostingDetail(
        fixture<unknown>('smartrecruiters-servicenow-posting'),
      )!;
      const reader = new SmartRecruitersReader({
        smartrecruiters: { get: jest.fn().mockResolvedValue(all) },
        usage: { smartrecruiters: { requests: 0, bytes: 0 } },
      } as unknown as BoardIndexClients);
      const boardId = await board(site, 'ServiceNow', 'ServiceNow');
      const read = await reader.readBoard(
        { id: boardId, slug: 'ServiceNow', status: 'pending' },
        new Map(),
      );
      await write(site, boardId, read);
      const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "user_content"."board_jobs" WHERE site = ${site}
      `;
      await queue.run((tx) =>
        store.writeDescriptions(
          tx,
          rows.map((row) => ({ id: row.id, ...detail })),
        ),
      );
      // The live path reads remote postings only; the index reads every
      // location type, so only the remote ones have a live counterpart.
      const path = '/v1/companies/ServiceNow/postings';
      const live = new Map(
        all.content
          .map((posting) =>
            smartRecruitersRemoteListing(posting, path, 'ServiceNow'),
          )
          .filter((listing): listing is JobListing => listing !== null)
          .filter((listing) =>
            all.content.some(
              (posting) =>
                posting.id === listing.id &&
                (posting.location as { remote?: unknown }).remote === true,
            ),
          )
          .map((listing) => [listing.id, { ...listing, ...detail }]),
      );

      expect(await expectParity(site, read, live)).toBe(live.size);
      expect(live.size).toBeGreaterThan(0);
    });
  });

  describe('the warm switch', () => {
    it('uses the index when the site is warm, else the live path', async () => {
      const index = new BoardIndexSearchService(asService);
      const job: JobSpec = {
        id: 'platform-1',
        title: 'Platform Engineer',
        remote: { scope: 'worldwide' },
        postedAt: new Date(Date.now() - DAY),
      };
      const cases: Array<{
        name: string;
        state: (site: BoardSite) => Promise<void>;
        fromIndex: boolean;
      }> = [
        {
          name: 'warm',
          state: (site) => siteState(site, new Date()),
          fromIndex: true,
        },
        {
          name: 'search disabled',
          state: (site) => siteState(site, new Date(), true),
          fromIndex: false,
        },
        {
          name: 'not warm yet',
          state: (site) => siteState(site, null),
          fromIndex: false,
        },
        {
          name: 'no site row',
          state: () => Promise.resolve(),
          fromIndex: false,
        },
      ];
      for (const { name, state, fromIndex } of cases) {
        const site = newSite();
        const boardId = await board(site, 'acme', 'Acme');
        await write(site, boardId, readOf([job], site));
        await state(site);
        const provider = new SiteProvider(site, index);

        const page = await provider.searchPage(
          { query: 'platform engineer' },
          { page: 1 },
        );

        expect({
          name,
          ids: page.listings.map((listing) => listing.id),
          live: provider.live.mock.calls.length,
        }).toEqual({
          name,
          ids: fromIndex ? ['platform-1'] : [],
          live: fromIndex ? 0 : 1,
        });
      }
    });
  });

  describe('the plan cache', () => {
    it('plans every search for its own values, even where Postgres would reuse a generic plan', async () => {
      // One connection: the session setting and the engine's prepared
      // statement are those of every search below.
      const single = new PrismaClient({
        datasources: { db: { url: `${DB_URL}?connection_limit=1` } },
      });
      try {
        // What Postgres may choose for the shared statement after five runs.
        await single.$executeRawUnsafe(
          'SET plan_cache_mode = force_generic_plan',
        );
        const index = new BoardIndexSearchService(
          single as unknown as PrismaService,
        );
        const site = newSite();
        for (let run = 0; run < 7; run += 1) {
          await index.searchPage(
            site,
            { query: 'kotlin' },
            { page: 1, dryRunIgnoresWarmState: true },
          );
        }

        const plans = await single.$queryRaw<
          Array<{ generic_plans: number; custom_plans: number }>
        >`
          SELECT generic_plans::int, custom_plans::int
          FROM pg_prepared_statements
          WHERE statement LIKE ${'%"board_jobs"%UNION ALL%'}
        `;
        expect(plans).toEqual([{ generic_plans: 0, custom_plans: 7 }]);
      } finally {
        await single.$disconnect();
      }
    });
  });

  describe('JobSearchService.fetchPostings', () => {
    it('creates the posting of an indexed job on a warm site, and searches a cold one live', async () => {
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '30';
      const warmSite = newSite();
      const coldSite = newSite();
      const indexed: JobSpec = {
        id: 'swe-1',
        title: 'Senior Software Engineer',
        remote: { scope: 'worldwide' },
        postedAt: new Date(Date.now() - 2 * DAY),
        description:
          'Build and run the services behind our product, review code and mentor engineers.',
        details: {
          employmentType: 'FULLTIME',
          salaryMin: 120_000,
          salaryMax: 150_000,
          salaryCurrency: 'USD',
        },
      };
      for (const site of [warmSite, coldSite]) {
        const boardId = await board(site, 'acme-corp', 'Acme Corp');
        await write(site, boardId, readOf([indexed], site));
      }
      await siteState(warmSite, new Date());

      const index = new BoardIndexSearchService(asService);
      const warm = new SiteProvider(warmSite, index);
      const cold = new SiteProvider(coldSite, index, {
        listings: [
          {
            ...specListing(
              {
                id: 'live-1',
                title: 'Software Engineer II',
                remote: { scope: 'worldwide' },
                postedAt: new Date(Date.now() - DAY),
                company: 'Live Co',
              },
              coldSite,
            ),
            description: 'A job read from the live feed of the cold site.',
          },
        ],
        hasMore: false,
      });
      const providers = new ProviderRegistry();
      providers.register(warm);
      providers.register(cold);
      const jobSearch = new JobSearchService(
        providers,
        new DeduplicationService(),
        new JobPostingsService(
          asService,
          silentLogger,
          new ExchangeRatesService(asService, silentLogger),
        ),
        new ProviderQueryLogService(asService),
        silentLogger,
      );

      const result = await jobSearch.fetchPostings([
        { query: 'software engineer' },
      ]);

      expect(result.failures).toEqual([]);
      expect(warm.live).not.toHaveBeenCalled();
      expect(cold.live).toHaveBeenCalledTimes(1);
      const postings = await prisma.$queryRaw<
        Array<{
          id: string;
          source: string;
          external_id: string;
          company: string;
          seniority: string | null;
          salary_min_usd: number | null;
          salary_max_usd: number | null;
          content_hash: string;
          is_remote: boolean;
        }>
      >`
        SELECT id, source, external_id, company, seniority, salary_min_usd,
               salary_max_usd, content_hash, is_remote
        FROM "user_content"."job_postings"
        WHERE source IN (${warmSite}, ${coldSite})
        ORDER BY source = ${warmSite} DESC
      `;
      const [fromIndex, fromLive] = postings;
      expect(postings).toHaveLength(2);
      expect(fromIndex).toEqual({
        id: fromIndex.id,
        source: warmSite,
        external_id: 'swe-1',
        company: 'Acme Corp',
        seniority: 'senior',
        salary_min_usd: 120_000,
        salary_max_usd: 150_000,
        content_hash: jobContentHash({
          title: indexed.title,
          company: 'Acme Corp',
          description: indexed.description!,
        }),
        is_remote: true,
      });
      expect(fromLive).toMatchObject({
        source: coldSite,
        external_id: 'live-1',
        company: 'Live Co',
      });
      expect(result.postings.map((posting) => posting.id).sort()).toEqual(
        postings.map((posting) => posting.id).sort(),
      );
    });
  });

  describe('the plan on 300,000 rows (row counts, not times)', () => {
    it('walks no old row for a common word, and uses the words index for a rare one', async () => {
      process.env.JOBS_MAX_POSTING_AGE_DAYS = '30';
      const site = newSite();
      const boardId = await board(site, 'bulk', 'Bulk');
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards" SET status = 'active'
        WHERE id = ${boardId}
      `;
      // 1% undated, 25% within the last 29 days, 74% older; "engineer" in
      // 90% of the titles (undated ones too), each "w<n>" in 10.
      await prisma.$executeRaw`
        INSERT INTO "user_content"."board_jobs"
          (id, board_id, site, external_id, title, url, is_remote, posted_at,
           description, search_words, row_hash, updated_at)
        SELECT gen_random_uuid()::text, ${boardId}, ${site}, 'bulk-' || n,
               CASE WHEN n % 10 = 0 THEN 'Designer W' ELSE 'Engineer W' END
                 || (n % 30000),
               'https://jobs.example/' || n, n % 2 = 0,
               CASE
                 WHEN n % 100 = 1 THEN NULL
                 WHEN n % 4 = 0 THEN now() - make_interval(days => n % 29)
                 ELSE now() - make_interval(days => 31 + n % 700)
               END,
               'The text.',
               CASE WHEN n % 10 = 0
                 THEN ARRAY['designer', 'w' || (n % 30000),
                            'designerw' || (n % 30000)]
                 ELSE ARRAY['engineer', 'w' || (n % 30000),
                            'engineerw' || (n % 30000)]
               END,
               'hash', now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 300000) AS n
      `;
      await prisma.$executeRaw`ANALYZE "user_content"."board_jobs"`;
      const cutoff = new Date(Date.now() - 30 * DAY);
      const [{ shown, total }] = await prisma.$queryRaw<
        Array<{ shown: number; total: number }>
      >`
        SELECT (count(*) FILTER (
                  WHERE posted_at >= ${cutoff}::timestamptz OR posted_at IS NULL
                ))::int AS shown,
               count(*)::int AS total
        FROM "user_content"."board_jobs" WHERE site = ${site}
      `;
      expect(total).toBe(300_000);
      expect(shown).toBe(78_000);

      const explain = async (groups: string[][]) => {
        const [row] = await prisma.$queryRaw<
          Array<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown> }> }>
        >(
          Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${buildBoardSearchQuery(
            { site, groups, cutoff, page: 1, pageSize: 60 },
          )}`,
        );
        return planNodes(row['QUERY PLAN'][0].Plan);
      };
      const walked = (nodes: Array<Record<string, unknown>>) =>
        nodes
          .filter((node) => node['Relation Name'] === 'board_jobs')
          .reduce(
            (sum, node) =>
              sum +
              (Number(node['Actual Rows'] ?? 0) +
                Number(node['Rows Removed by Filter'] ?? 0) +
                Number(node['Rows Removed by Index Recheck'] ?? 0)) *
                Number(node['Actual Loops'] ?? 1),
            0,
          );

      const common = await explain([['engineer']]);
      expect(walked(common)).toBeGreaterThan(0);
      expect(walked(common)).toBeLessThanOrEqual(shown);

      // Its 10 jobs are all recent.
      const rare = await explain([['w12344']]);
      expect(
        rare.some(
          (node) => node['Index Name'] === 'board_jobs_search_words_idx',
        ),
      ).toBe(true);

      await prisma.$executeRaw`
        DELETE FROM "user_content"."company_boards" WHERE id = ${boardId}
      `;
      await prisma.$executeRaw`ANALYZE "user_content"."board_jobs"`;
    });
  });
});
