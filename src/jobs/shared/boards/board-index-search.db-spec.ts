/**
 * Real-database checks of the board index search over `job_postings`: the
 * search SQL returns exactly what the live feed search (`searchFeeds`:
 * `matchesSearch` and the remote and country filters) accepts of the open
 * postings a search may show, of any age; a posting the job wrote equals
 * what a search would have stored from the live mapping of the same job;
 * the warm switch picks the index or the live path; a search through
 * `JobSearchService.fetchPostings` answers a warm site with its stored
 * postings and writes none; and on 300,000 postings the query walks only
 * about a page of the newest rows for a common word and uses the words
 * index for a rare one (row counts, not times), the plan and time of two
 * common words never together are printed, and a search past its
 * deadline is stopped by its statement timeout.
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
import { createHash, randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrismaPg } from '@prisma/adapter-pg';
import { type JobPosting, Prisma, PrismaClient } from '@prisma/client';
import { pgConnectionString } from '../../../common/utils/pg-connection.utils';
import { prismaAdapter } from '../../../database/prisma-adapter';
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
import { usdConverter } from '../currency/usd-converter';
import { JobProviderError } from '../errors/job-errors';
import { jobContentHash } from '../extraction/requirement-extractor.service';
import { JobPostingsService } from '../postings/job-postings.service';
import { listingToPostingData } from '../postings/posting.mapper';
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
import { BoardPostingsStore } from './board-postings.store';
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
const TO_USD = usdConverter(new Map([['USD', 1]]));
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
  readonly syndicationAllowed = false;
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
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const asService = prisma as unknown as PrismaService;
  const registry = new BoardRegistryService(asService);
  const store = new BoardPostingsStore(asService);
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
      store.writeBoardRead(tx, site, boardId, read, new Date(), TO_USD),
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
    // Cascades to the boards' listings.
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
    it('returns exactly what the live feed search accepts of the jobs a search may show, of any age', async () => {
      // The max posting age does not limit what a search shows.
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
          id: 'fs-old',
          title: 'Full Stack Engineer',
          country: 'AR',
          postedAt: ago(45),
        },
        {
          id: 'fs-undated',
          title: 'Fullstack Developer',
          remote: { scope: 'unknown' },
          postedAt: null,
        },
      ];
      // A board's 404 does not hide its jobs: they close a day later.
      const onMissingBoard: JobSpec = {
        id: 'fe-missing-board',
        title: 'Frontend Developer',
        country: 'AR',
        postedAt: ago(11),
      };
      const hidden: JobSpec[] = [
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
      // A closed posting is not shown: its board missed it twice.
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
      await write(site, gone, readOf([], site));
      await write(site, gone, readOf([], site));
      const missing = await board(site, 'missing', 'Missing');
      await write(site, missing, readOf([onMissingBoard], site));
      await write(site, missing, {
        status: 'missing',
        listedIds: [],
        jobs: [],
      });
      const index = new BoardIndexSearchService(asService);
      const feed: FeedJob[] = [...shown, onMissingBoard].map((spec) => ({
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

  describe('posting from the job', () => {
    /** The stored posting of `listing` the index finds by its title. */
    async function fromIndex(
      index: BoardIndexSearchService,
      site: BoardSite,
      listing: JobListing,
    ): Promise<JobPosting | undefined> {
      for (let page = 1; page <= 20; page += 1) {
        const found = await index.searchPage(
          site,
          { query: listing.title },
          { page, dryRunIgnoresWarmState: true },
        );
        const hit = found?.postings?.find(
          (each) => each.external_id === listing.id,
        );
        if (hit || !found?.hasMore) {
          return hit;
        }
      }
      return undefined;
    }

    /**
     * Checks that every job the reader read, found through the index, is
     * the posting a search would have stored from `live` (today's live
     * mapping of the same job), column by column, with its source the test
     * site's name (in production both are the site). A title without Latin
     * words is searchable by neither path, and is left out.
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
        const stored: Record<string, unknown> = { ...found };
        for (const key of [
          'id',
          'first_seen_at',
          'last_seen_at',
          'created_at',
          'updated_at',
        ]) {
          delete stored[key];
        }
        const upserted = listingToPostingData(
          { ...expected, source: site },
          new Date(),
          TO_USD,
        )!;
        expect(stored).toEqual({
          ...upserted,
          last_seen_at: undefined,
          salary_min_usd: upserted.salary_min_usd ?? null,
          salary_max_usd: upserted.salary_max_usd ?? null,
        });
        checked += 1;
      }
      return checked;
    }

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
        SELECT id FROM "user_content"."job_postings" WHERE source = ${site}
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
      // One connection: the session setting and the prepared statement are
      // those of every search below. Named statements, which Postgres keeps
      // and may move to a generic plan (Prisma 6's engine named them; the
      // Prisma 7 adapter does only with a name generator).
      const single = new PrismaClient({
        adapter: new PrismaPg(
          { connectionString: pgConnectionString(DB_URL), max: 1 },
          {
            statementNameGenerator: (query) =>
              `s${createHash('sha1').update(query.sql).digest('hex').slice(0, 20)}`,
          },
        ),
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
          WHERE statement LIKE ${'%"job_postings"%p.search_words &&%'}
        `;
        expect(plans).toEqual([{ generic_plans: 0, custom_plans: 7 }]);
      } finally {
        await single.$disconnect();
      }
    });
  });

  describe('JobSearchService.fetchPostings', () => {
    it('answers a warm site with its stored postings and writes none, and searches a cold one live', async () => {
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
      const stored = () => prisma.$queryRaw<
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
          xmin: string;
        }>
      >`
        SELECT id, source, external_id, company, seniority, salary_min_usd,
               salary_max_usd, content_hash, is_remote, xmin::text
        FROM "user_content"."job_postings"
        WHERE source IN (${warmSite}, ${coldSite})
        ORDER BY source = ${warmSite} DESC, external_id
      `;
      const [warmBefore] = await stored();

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
      const [fromIndex, fromLive, coldIndexed] = await stored();
      // The warm site's posting is the job's, untouched by the search.
      expect(fromIndex).toEqual({
        ...warmBefore,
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
      expect(coldIndexed).toMatchObject({
        source: coldSite,
        external_id: 'swe-1',
      });
      expect(fromLive).toMatchObject({
        source: coldSite,
        external_id: 'live-1',
        company: 'Live Co',
      });
      expect(result.postings.map((posting) => posting.id).sort()).toEqual(
        [fromIndex.id, fromLive.id].sort(),
      );
      const [logged] = await prisma.$queryRaw<Array<{ posting_ids: string[] }>>`
        SELECT posting_ids FROM "user_content"."provider_query_fetches"
        WHERE source = ${warmSite}
      `;
      expect(logged.posting_ids).toEqual([fromIndex.id]);
    });
  });

  describe('the plan on 300,000 postings (row counts, not times)', () => {
    it('walks about a page of the newest rows for a common word, uses the words index for a rare one, finds old postings, and stops a search past its deadline', async () => {
      const site = newSite();
      const other = newSite();
      // 270,000 postings of the site: 1% undated, 25% within the last 29
      // days, 74% older; 5% without their text (all recent); "engineer" in
      // 90% of the titles (undated ones too), each "w<n>" in 9. And 30,000
      // recent postings of another source, all "engineer".
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description,
           description_complete, url, is_remote, posted_at, content_hash,
           search_words, updated_at)
        SELECT gen_random_uuid()::text, ${site}, 'bulk-' || n,
               CASE WHEN n % 10 = 0 THEN 'Designer W' ELSE 'Engineer W' END
                 || (n % 30000),
               'Bulk', CASE WHEN n % 20 = 4 THEN '' ELSE 'The text.' END,
               n % 20 <> 4, 'https://jobs.example/' || n, n % 2 = 0,
               CASE
                 WHEN n % 100 = 1 THEN NULL
                 WHEN n % 4 = 0
                   THEN now() AT TIME ZONE 'UTC' - make_interval(days => n % 29)
                 ELSE now() AT TIME ZONE 'UTC' - make_interval(days => 31 + n % 700)
               END,
               'hash',
               CASE WHEN n % 10 = 0
                 THEN ARRAY['designer', 'w' || (n % 30000),
                            'designerw' || (n % 30000)]
                 ELSE ARRAY['engineer', 'w' || (n % 30000),
                            'engineerw' || (n % 30000)]
               END,
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 270000) AS n
      `;
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description, url,
           posted_at, content_hash, search_words, updated_at)
        SELECT gen_random_uuid()::text, ${other}, 'other-' || n,
               'Engineer', 'Other', 'The text.', 'https://jobs.example/o' || n,
               now() AT TIME ZONE 'UTC' - make_interval(days => n % 29),
               'hash', ARRAY['engineer'], now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 30000) AS n
      `;
      try {
        await prisma.$executeRaw`ANALYZE "user_content"."job_postings"`;
        const [{ described, total }] = await prisma.$queryRaw<
          Array<{ described: number; total: number }>
        >`
          SELECT (count(*) FILTER (WHERE description_complete))::int AS described,
                 count(*)::int AS total
          FROM "user_content"."job_postings" WHERE source = ${site}
        `;
        expect(total).toBe(270_000);
        expect(described).toBe(256_500);

        const query = (groups: string[][]) =>
          buildBoardSearchQuery({ site, groups, page: 1, pageSize: 60 });
        const explain = async (groups: string[][]) => {
          const [row] = await prisma.$queryRaw<
            Array<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown> }> }>
          >(
            Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query(groups)}`,
          );
          return planNodes(row['QUERY PLAN'][0].Plan);
        };
        const walked = (nodes: Array<Record<string, unknown>>) =>
          nodes
            .filter((node) => node['Relation Name'] === 'job_postings')
            .reduce(
              (sum, node) =>
                sum +
                (Number(node['Actual Rows'] ?? 0) +
                  Number(node['Rows Removed by Filter'] ?? 0) +
                  Number(node['Rows Removed by Index Recheck'] ?? 0)) *
                  Number(node['Actual Loops'] ?? 1),
              0,
            );

        // About 61 rows (the page and the extra row) and the designers
        // between them; never the 229,500 described "engineer" rows.
        const common = await explain([['engineer']]);
        expect(walked(common)).toBeGreaterThan(0);
        expect(walked(common)).toBeLessThanOrEqual(2 * 61);
        expect(
          common.some(
            (node) => node['Index Name'] === 'job_postings_board_search_idx',
          ),
        ).toBe(true);
        expect(common.map((node) => node['Node Type'])).not.toContain('Sort');

        // Its 9 postings are all recent and described.
        const rare = await explain([['w12348']]);
        expect(
          rare.some(
            (node) => node['Index Name'] === 'job_postings_search_words_idx',
          ),
        ).toBe(true);

        // Its 9 postings were all posted 31 days ago or more: all found.
        const old = await prisma.$queryRaw<JobPosting[]>(query([['w2']]));
        expect(old).toHaveLength(9);
        for (const posting of old) {
          expect(posting.posted_at!.getTime()).toBeLessThan(
            Date.now() - 30 * DAY,
          );
        }

        // Two common words no posting has together, the worst case with no
        // age bound: its plan and time are printed, not asserted.
        const [never] = await prisma.$queryRaw<
          Array<{
            'QUERY PLAN': Array<{
              Plan: Record<string, unknown>;
              'Execution Time': number;
            }>;
          }>
        >(
          Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${query([['engineer'], ['designer']])}`,
        );
        const neverPlan = never['QUERY PLAN'][0];
        const describeNode = (node: Record<string, unknown>): string =>
          [
            typeof node['Node Type'] === 'string' ? node['Node Type'] : '',
            typeof node['Index Name'] === 'string'
              ? `on ${node['Index Name']}`
              : '',
            `rows ${Number(node['Actual Rows'])}`,
            node['Rows Removed by Filter'] === undefined
              ? ''
              : `removed by filter ${Number(node['Rows Removed by Filter'])}`,
          ]
            .filter((part) => part !== '')
            .join(' ');
        console.info(
          `Two common words never together, on 270,000 postings: ${planNodes(neverPlan.Plan).map(describeNode).join(' | ')}; ${neverPlan['Execution Time'].toFixed(1)} ms`,
        );

        // A search past its deadline is stopped by Postgres (its statement
        // timeout) and fails as the provider's http error.
        const failed = await new BoardIndexSearchService(asService)
          .searchPage(
            site,
            { query: 'engineer designer' },
            {
              page: 1,
              deadline: Date.now() + 1,
              dryRunIgnoresWarmState: true,
            },
          )
          .catch((error: unknown) => error);
        expect(failed).toBeInstanceOf(JobProviderError);
        expect(failed).toMatchObject({ kind: 'http', provider: site });
        expect(String((failed as Error).cause)).toMatch(/statement timeout/);
      } finally {
        await prisma.$executeRaw`
          DELETE FROM "user_content"."job_postings"
          WHERE source IN (${site}, ${other})
        `;
        await prisma.$executeRaw`ANALYZE "user_content"."job_postings"`;
      }
    });
  });
});
