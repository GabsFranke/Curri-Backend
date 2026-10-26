/**
 * Real-database checks of the public job board's latest jobs
 * (`job-board-feed.service.ts`): the base rule (public-board sources
 * only, a description, not expired, seen within 14 days by the seen rule,
 * however long ago it was posted), cross-site duplicates shown once, the
 * dashboard's posting filters with the same meaning, sorts, company
 * stacks, facets, the detail's 404s, the latest-jobs index; visitor
 * searches over stub job sites with the real search service and query log
 * (a slow site, a warm board site, a site that needs the end user); and
 * on 300,000 postings the base read walks `job_postings_latest_idx` with
 * no sort, in under 200 ms. Also the board import into a signed-in user's
 * inbox
 * (`board-import.service.ts`): the board's jobs in its order, its filters,
 * its searches, the rows already in the inbox left as they are, and a job
 * on two sites kept under the copy the user has.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARD_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/public --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board, posting, listing and user it writes uses its own random
 * site, source and user names, and is deleted afterwards. No job site is
 * called.
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { LoggerService } from '../../logger/logger.service';
import { FeedWhereResolver } from '../dashboard/core/feed-where.resolver';
import { FEED_MAX_POSTINGS } from '../dashboard/core/jobs-dashboard.constants';
import { BoardImportService } from '../dashboard/feed/board-import.service';
import { RunResultsWriter } from '../dashboard/runs/run-results.writer';
import type { SalaryOptionsService } from '../dashboard/feed/salary-options.service';
import type {
  JobProvider,
  ProviderCallOptions,
  ProviderPage,
  SearchPlanContext,
} from '../interfaces/job-provider.interface';
import { JobCacheService } from '../shared/cache/job-cache.service';
import { ExchangeRatesService } from '../shared/currency/exchange-rates.service';
import { JobPostingsService } from '../shared/postings/job-postings.service';
import { postingToListing } from '../shared/postings/posting.mapper';
import { ProviderQueryLogService } from '../shared/postings/provider-query-log.service';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import { ProviderRegistry } from '../shared/providers/provider-registry';
import { JobSearchService } from '../shared/services/job-search.service';
import type { JobListing, SearchQuery } from '../types/job.types';
import type { JobBoardFeedQueryDto } from './dto/job-board-query.dto';
import {
  BOARD_SEARCH_WAIT_MS,
  JobBoardFeedService,
  boardVisibleSql,
  latestJobsSql,
} from './job-board-feed.service';
import { JobBoardStatsService } from './job-board-stats.service';
import { JobBoardWhereResolver } from './job-board-where.resolver';

jest.setTimeout(600_000);

const DB_URL = process.env.JOBS_BOARD_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARD_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
/** A board site: its postings are listed by boards. */
const BOARD = `zz-board-test-${RUN}`;
/** A public source searched live: seen by its last_seen_at only. */
const OPEN = `zz-board-test-${RUN}-open`;
/** A public source that gives only an excerpt (as Careerjet). */
const EXCERPT = `zz-board-test-${RUN}-excerpt`;
/** A paid source, never on the board. */
const PAID = `zz-board-test-${RUN}-paid`;
const BULK_BOARD = `zz-board-test-${RUN}-bulk`;
const BULK_PAID = `zz-board-test-${RUN}-bulk-paid`;
/** Stub job sites of the searches. */
const FAST = `zz-board-test-${RUN}-fast`;
const SLOW = `zz-board-test-${RUN}-slow`;
const END_USER = `zz-board-test-${RUN}-end-user`;
/** The board stats' own postings, counted apart from the others. */
const STATS = `zz-board-test-${RUN}-stats`;
/** Company job board sites of the stats' check date (board_index_sites). */
const STATS_SITES = [`${STATS}-warm-old`, `${STATS}-warm`, `${STATS}-cold`];
/** Exactly 2,000 jobs, then one more: when the base counts as capped. */
const CAP = `zz-board-test-${RUN}-cap`;
const SOURCES = [
  BOARD,
  OPEN,
  EXCERPT,
  PAID,
  BULK_BOARD,
  BULK_PAID,
  FAST,
  SLOW,
  END_USER,
  STATS,
  CAP,
];
const USER = `auth0|board-test-${RUN}`;
const DAY = 24 * 60 * 60 * 1000;
const LONG = `${'Build accessible interfaces with the team. '.repeat(30)}End.`;

const logger = {
  log: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn(),
  error: jest.fn(),
} as unknown as LoggerService;

/** Every node of an `EXPLAIN (FORMAT JSON)` plan, subplans included. */
function planNodes(
  node: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const children = (node.Plans as Array<Record<string, unknown>>) ?? [];
  return [node, ...children.flatMap(planNodes)];
}

interface Fixture {
  source: string;
  company: string;
  title?: string;
  description?: string;
  descriptionComplete?: boolean;
  url?: string;
  /** null: undated. */
  postedDaysAgo?: number | null;
  firstSeenDaysAgo?: number;
  lastSeenDaysAgo?: number;
  /** Negative: expired that many days ago. */
  expiresInDays?: number;
  boards?: string[];
  data?: Partial<Prisma.JobPostingUncheckedCreateInput>;
}

describe('the public job board on a real database (5899)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const asService = prisma as unknown as PrismaService;
  const rates = new ExchangeRatesService(asService, logger);
  const now = new Date();
  const daysAgo = (days: number): Date => new Date(now.getTime() - days * DAY);
  const ids: Record<string, string> = {};
  const nameOf = (id: string): string =>
    Object.entries(ids).find(([, value]) => value === id)?.[0] ?? id;

  /** A board service whose public-board sources are `sources`. */
  function boardService(
    sources: string[] = [BOARD, OPEN, EXCERPT],
  ): JobBoardFeedService {
    return new JobBoardFeedService(
      asService,
      {
        getPublicBoardSources: () => sources,
        getListingTerms: () => ({
          attributionName: null,
          syndicationAllowed: false,
        }),
      } as unknown as JobSearchService,
      new DeduplicationService(),
      new JobCacheService(asService, logger),
      new JobBoardWhereResolver(asService, rates),
      {} as SalaryOptionsService,
    );
  }

  async function board(slug: string, readDaysAgo: number): Promise<string> {
    const row = await prisma.companyBoard.create({
      data: {
        site: BOARD,
        slug,
        slug_key: slug,
        origin: 'list',
        status: 'active',
        last_read_at: daysAgo(readDaysAgo),
      },
    });
    return row.id;
  }

  async function posting(name: string, fixture: Fixture): Promise<void> {
    const posted =
      fixture.postedDaysAgo === undefined ? 1 : fixture.postedDaysAgo;
    const row = await prisma.jobPosting.create({
      data: {
        source: fixture.source,
        external_id: name,
        title: fixture.title ?? `Engineer ${name}`,
        company: fixture.company,
        description: fixture.description ?? LONG,
        description_complete: fixture.descriptionComplete ?? true,
        url: fixture.url ?? `https://jobs.example/${RUN}/${name}`,
        posted_at: posted === null ? null : daysAgo(posted),
        expires_at:
          fixture.expiresInDays === undefined
            ? null
            : new Date(now.getTime() + fixture.expiresInDays * DAY),
        content_hash: `hash-${name}`,
        search_words: ['engineer'],
        first_seen_at: daysAgo(fixture.firstSeenDaysAgo ?? 40),
        last_seen_at: daysAgo(fixture.lastSeenDaysAgo ?? 1),
        ...fixture.data,
      },
    });
    ids[name] = row.id;
    for (const boardId of fixture.boards ?? []) {
      await prisma.boardListing.create({
        data: { board_id: boardId, posting_id: row.id },
      });
    }
  }

  /** Every posting id of a board request, page by page, in order. */
  async function boardIds(
    service: JobBoardFeedService,
    query: JobBoardFeedQueryDto = {},
  ): Promise<string[]> {
    const found: string[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const feed = await service.getFeed({ ...query, page, limit: 50 });
      found.push(...feed.items.map((item) => item.postingId));
      if (!feed.hasMore) {
        return found;
      }
    }
    throw new Error('More than 50 pages');
  }

  const PARITY = ['par1', 'par2', 'par3', 'par4', 'par5', 'par6'];

  beforeAll(async () => {
    const [{ db }] = await prisma.$queryRaw<
      Array<{ db: string }>
    >`SELECT current_database() AS db`;
    if (db !== 'curri_jobs_test') {
      throw new Error(`Refusing to run against ${db}`);
    }
    await prisma.appUser.create({
      data: { auth0_user_id: USER, email: `${RUN}@board.test` },
    });
    const readYesterday = await board('read-yesterday', 1);
    const read15 = await board('read-15', 15);

    // Ages and expiry (seen by a search a day ago): no age hides an open job.
    const age = { source: OPEN, company: 'Age Co' };
    await posting('ageP10', { ...age, postedDaysAgo: 10 });
    await posting('ageP45', { ...age, postedDaysAgo: 45 });
    await posting('ageU9', {
      ...age,
      postedDaysAgo: null,
      firstSeenDaysAgo: 9,
    });
    await posting('ageU60', {
      ...age,
      postedDaysAgo: null,
      firstSeenDaysAgo: 60,
    });
    await posting('ageExpired', {
      ...age,
      postedDaysAgo: 5,
      expiresInDays: -1,
    });
    await posting('ageExpiresLater', {
      ...age,
      postedDaysAgo: 5,
      expiresInDays: 1,
    });

    // The seen rule: a board job is never rewritten, so its last_seen_at
    // is old; its board's last read vouches for it.
    const seen = { company: 'Seen Co' };
    await posting('seenBoardYesterday', {
      ...seen,
      source: BOARD,
      postedDaysAgo: 3,
      lastSeenDaysAgo: 30,
      boards: [readYesterday],
    });
    await posting('seenBoard15', {
      ...seen,
      source: BOARD,
      postedDaysAgo: 3.1,
      lastSeenDaysAgo: 30,
      boards: [read15],
    });
    await posting('seenSearch2', {
      ...seen,
      source: OPEN,
      postedDaysAgo: 3.2,
      lastSeenDaysAgo: 2,
    });
    await posting('seenSearch15', {
      ...seen,
      source: OPEN,
      postedDaysAgo: 3.3,
      lastSeenDaysAgo: 15,
    });

    // Texts: a board job waiting for its text; an excerpt.
    await posting('textUndescribed', {
      source: BOARD,
      company: 'Text Co',
      description: '',
      descriptionComplete: false,
      lastSeenDaysAgo: 30,
      boards: [readYesterday],
    });
    await posting('textExcerpt', {
      source: EXCERPT,
      company: 'Text Co',
      description: 'A short excerpt of the job.',
      descriptionComplete: false,
      postedDaysAgo: 1.2,
    });

    await posting('paid', { source: PAID, company: 'Paid Co' });

    // The same job on a board and on a live source (same link and title).
    const dup = {
      company: 'Dup Co',
      title: 'Platform Engineer',
      url: `https://dup.example/${RUN}/platform`,
    };
    await posting('dupBoard', {
      ...dup,
      source: BOARD,
      postedDaysAgo: 4,
      lastSeenDaysAgo: 30,
      boards: [readYesterday],
    });
    await posting('dupOpen', {
      ...dup,
      source: OPEN,
      postedDaysAgo: 4 + 1 / 24,
    });

    // Stacks: 7 jobs of one company (two spellings), 2 of another.
    for (let n = 1; n <= 7; n += 1) {
      await posting(`stack${n}`, {
        source: BOARD,
        company: n % 2 === 0 ? 'Stackwise, Inc.' : 'Stackwise',
        title: `Stacker Engineer ${n}`,
        postedDaysAgo: n + 2 / 24,
        lastSeenDaysAgo: 30,
        boards: [readYesterday],
      });
    }
    await posting('stackOther1', {
      source: OPEN,
      company: 'Initech',
      title: 'Stacker Lead',
      postedDaysAgo: 1.5,
    });
    await posting('stackOther2', {
      source: OPEN,
      company: 'Initech',
      title: 'Stacker Lead Two',
      postedDaysAgo: 2.5,
    });

    // The parity group, held by a user too.
    const par = { source: OPEN };
    await posting('par1', {
      ...par,
      company: 'Parity One',
      title: 'Senior React Engineer',
      description: `Build React apps with TypeScript. ${LONG}`,
      postedDaysAgo: 1,
      data: {
        location: 'Remote',
        is_remote: true,
        remote_scope: 'worldwide',
        employment_type: 'FULLTIME',
        seniority: 'senior',
        min_years_experience: 5,
        salary_max: 150_000,
        salary_currency: 'USD',
        salary_max_usd: 150_000,
      },
    });
    await posting('par2', {
      ...par,
      company: 'Parity Two',
      title: 'Java Developer',
      postedDaysAgo: 5.5,
      data: {
        location: 'Buenos Aires',
        country: 'AR',
        employment_type: 'CONTRACTOR',
        seniority: 'mid',
        min_years_experience: 2,
        salary_min: 50_000,
        salary_currency: 'USD',
        salary_min_usd: 50_000,
      },
    });
    await posting('par3', {
      ...par,
      company: 'Parity Three',
      title: 'React Native Developer',
      description: `Mobile apps, with some Java. ${LONG}`,
      postedDaysAgo: 8,
      data: {
        location: 'Remote (AR, BR)',
        is_remote: true,
        remote_scope: 'restricted',
        location_restrictions: ['AR', 'BR'],
        employment_type: 'PARTTIME',
        seniority: null,
      },
    });
    await posting('par4', {
      ...par,
      company: 'Parity Four',
      title: 'Junior Designer',
      postedDaysAgo: 12,
      data: {
        location: 'Lisbon',
        country: 'PT',
        employment_type: 'INTERN',
        seniority: 'entry',
        min_years_experience: 0,
        salary_min: 20_000,
        salary_max: 30_000,
        salary_currency: 'EUR',
        salary_min_usd: 23_000,
        salary_max_usd: 35_000,
      },
    });
    await posting('par5', {
      ...par,
      company: 'Parity Five',
      title: 'Lead React Engineer',
      postedDaysAgo: 20,
      data: {
        location: 'Remote',
        is_remote: true,
        remote_scope: 'unknown',
        employment_type: 'FULLTIME',
        seniority: 'lead',
        min_years_experience: 8,
        salary_max: 200_000,
        salary_currency: 'XXX',
      },
    });
    await posting('par6', {
      ...par,
      company: 'Parity Six',
      title: 'Director of Engineering',
      postedDaysAgo: null,
      firstSeenDaysAgo: 6,
      data: {
        location: 'Anywhere',
        is_remote: true,
        remote_scope: 'worldwide',
        seniority: 'director',
        min_years_experience: 10,
      },
    });
    await prisma.userJobState.createMany({
      data: PARITY.map((name) => ({
        auth0_user_id: USER,
        posting_id: ids[name],
      })),
    });
  });

  /** Users of the board import, each with an empty inbox. */
  const importUsers: string[] = [];
  async function importUser(): Promise<string> {
    const userId = `${USER}-import-${importUsers.length}`;
    await prisma.appUser.create({
      data: {
        auth0_user_id: userId,
        email: `${RUN}-import-${importUsers.length}@board.test`,
      },
    });
    importUsers.push(userId);
    return userId;
  }

  /** The inbox of a user, in its relevance order. */
  const inboxOf = (userId: string) =>
    prisma.userJobState.findMany({
      where: { auth0_user_id: userId },
      orderBy: { relevance_rank: 'asc' },
    });

  afterAll(async () => {
    // Cascades to its job states.
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [USER, ...importUsers] } },
    });
    // Cascades to their listings.
    await prisma.jobPosting.deleteMany({ where: { source: { in: SOURCES } } });
    await prisma.providerQueryFetch.deleteMany({
      where: { source: { in: SOURCES } },
    });
    await prisma.companyBoard.deleteMany({
      where: { site: { in: [BOARD, BULK_BOARD] } },
    });
    await prisma.boardIndexSite.deleteMany({
      where: { site: { in: STATS_SITES } },
    });
    await prisma.$disconnect();
  });

  /** Board stats over `sources`, counted fresh (a new service has no kept numbers). */
  function statsService(sources: string[]): JobBoardStatsService {
    return new JobBoardStatsService(
      asService,
      { getPublicBoardSources: () => sources } as unknown as JobSearchService,
      logger,
    );
  }

  describe('the base rule', () => {
    let base: string[];

    beforeAll(async () => {
      base = (await boardIds(boardService())).map(nameOf);
    });

    it('keeps an open posting of any age (45 days, undated and first seen 60 days ago), and drops the expired', () => {
      expect(base).toEqual(
        expect.arrayContaining([
          'ageP10',
          'ageP45',
          'ageU9',
          'ageU60',
          'ageExpiresLater',
        ]),
      );
      expect(base).not.toContain('ageExpired');
    });

    it('keeps a board job whose board was read yesterday, though no search saw it for 30 days; drops one whose board was last read 15 days ago', () => {
      expect(base).toContain('seenBoardYesterday');
      expect(base).not.toContain('seenBoard15');
    });

    it('reads a live posting by its last_seen_at alone', () => {
      expect(base).toContain('seenSearch2');
      expect(base).not.toContain('seenSearch15');
    });

    it('drops a board job still waiting for its text, keeps an excerpt', () => {
      expect(base).not.toContain('textUndescribed');
      expect(base).toContain('textExcerpt');
    });

    it('never shows a paid source', () => {
      expect(base).not.toContain('paid');
    });

    it('shows a job on two sites once, the first read', () => {
      expect(base).toContain('dupBoard');
      expect(base).not.toContain('dupOpen');
    });

    it('holds exactly the expected postings, in the found order by default', () => {
      expect(base).toEqual([
        'par1',
        'stack1',
        'textExcerpt',
        'stackOther1',
        'stack2',
        'stackOther2',
        'seenBoardYesterday',
        'stack3',
        'seenSearch2',
        'dupBoard',
        'stack4',
        'ageExpiresLater',
        'stack5',
        'par2',
        'par6',
        'stack6',
        'stack7',
        'par3',
        'ageU9',
        'ageP10',
        'par4',
        'par5',
        'ageP45',
        'ageU60',
      ]);
    });
  });

  describe('the board stats', () => {
    beforeAll(async () => {
      const readYesterday = await board('stats-read-yesterday', 1);
      const stats = { source: STATS };
      // Counted: one company spelled two ways, another, two placeholders, a
      // board job, and an open job posted 45 days ago.
      await posting('statsAcmeInc', { ...stats, company: 'Acme, Inc.' });
      await posting('statsAcmeCaps', { ...stats, company: 'ACME' });
      await posting('statsAcmeLabs', { ...stats, company: 'Acme Labs' });
      await posting('statsConfidential', { ...stats, company: 'Confidential' });
      await posting('statsUnknown', { ...stats, company: 'Unknown Company' });
      await posting('statsBoard', {
        ...stats,
        company: 'Board Co',
        lastSeenDaysAgo: 30,
        boards: [readYesterday],
      });
      await posting('statsPosted45', {
        ...stats,
        company: 'Acme Labs',
        postedDaysAgo: 45,
      });
      // Not counted: the rule leaves each one out.
      const hidden = { ...stats, company: 'Hidden Co' };
      await posting('statsExpired', { ...hidden, expiresInDays: -1 });
      await posting('statsUnseen', { ...hidden, lastSeenDaysAgo: 15 });
      await posting('statsUndescribed', {
        ...hidden,
        description: '',
        descriptionComplete: false,
      });
      await posting('statsPaid', { source: PAID, company: 'Paid Stats Co' });

      // The check date: the oldest run of a warm site; a cold site never counts.
      await prisma.boardIndexSite.createMany({
        data: [
          {
            site: STATS_SITES[0],
            warm_at: new Date('2000-01-05T00:00:00.000Z'),
            last_run_at: new Date('2000-01-10T06:00:00.000Z'),
          },
          {
            site: STATS_SITES[1],
            warm_at: new Date('2000-01-05T00:00:00.000Z'),
            last_run_at: new Date('2000-02-10T06:00:00.000Z'),
          },
          {
            site: STATS_SITES[2],
            warm_at: null,
            last_run_at: new Date('1999-01-01T00:00:00.000Z'),
          },
        ],
      });
    });

    it('counts the jobs the rule lets through and their companies by stack key, with the oldest warm site run', async () => {
      const stats = await statsService([STATS]).stats();

      expect(stats).toMatchObject({
        // Acme, Inc.; ACME; Acme Labs twice; Confidential; Unknown Company; Board Co.
        jobs: 7,
        // acme, acme labs, board co: placeholders name no company.
        companies: 3,
        checkedAt: '2000-01-10T06:00:00.000Z',
      });
      expect(Date.parse(stats.computedAt)).toBeGreaterThan(Date.now() - 60_000);
    });

    it("counts the board list's own postings, a job on two sites twice", async () => {
      const service = boardService();
      const listed = await boardIds(service);
      const stats = await statsService([BOARD, OPEN, EXCERPT]).stats();

      // dupBoard and dupOpen are one job on the list, two rows in the count.
      expect(listed).toHaveLength(24);
      expect(stats.jobs).toBe(listed.length + 1);
      // Age, Seen, Text, Dup, Stackwise (two spellings), Initech, Parity One to Six.
      expect(stats.companies).toBe(12);
      await expect(service.getFeed({})).resolves.toMatchObject({
        baseCapped: false,
      });
    });
  });

  it('is capped only when more than 2,000 jobs match: not at exactly 2,000, and at 2,001 it keeps the newest 2,000', async () => {
    const urlPrefix = `https://jobs.example/${RUN}/cap/`;
    const seed = (from: number, to: number) => prisma.$executeRaw`
      INSERT INTO "user_content"."job_postings"
        (id, source, external_id, title, company, description, url,
         posted_at, content_hash, search_words, first_seen_at, last_seen_at,
         updated_at)
      SELECT gen_random_uuid()::text, ${CAP}, 'cap-' || n, 'Cap Engineer ' || n,
             'Cap Co ' || (n % 50), 'The text.',
             ${urlPrefix}::text || n,
             now() AT TIME ZONE 'UTC' - make_interval(mins => n),
             'hash', ARRAY['engineer'],
             now() AT TIME ZONE 'UTC' - interval '2 days',
             now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'
      FROM generate_series(${from}::int, ${to}::int) AS n
    `;
    await seed(1, 2000);
    const exact = await boardService([CAP]).getFeed({});
    expect(exact).toMatchObject({
      total: 2000,
      baseTotal: 2000,
      baseCapped: false,
    });

    // The 2,001st is the oldest: it is the extra row, never listed.
    await seed(2001, 2001);
    const over = await boardService([CAP]).getFeed({ limit: 50, page: 40 });
    expect(over).toMatchObject({
      total: 2000,
      baseTotal: 2000,
      baseCapped: true,
      hasMore: false,
    });
    expect(over.items.map((item) => item.job.title)).not.toContain(
      'Cap Engineer 2001',
    );
    await prisma.jobPosting.deleteMany({ where: { source: CAP } });
  });

  it('sorts by found (posted, else first seen) and by posted (undated last)', async () => {
    const service = boardService();
    const age = { companies: ['Age Co'] };
    const found = ['ageExpiresLater', 'ageU9', 'ageP10', 'ageP45', 'ageU60'];

    expect((await boardIds(service, age)).map(nameOf)).toEqual(found);
    expect(
      (await boardIds(service, { ...age, sort: 'posted' })).map(nameOf),
    ).toEqual(['ageExpiresLater', 'ageP10', 'ageP45', 'ageU9', 'ageU60']);
    // Without search words, relevance is found.
    expect(
      (await boardIds(service, { ...age, sort: 'relevance' })).map(nameOf),
    ).toEqual(found);
  });

  it.each<[string, JobBoardFeedQueryDto]>([
    ['no filter', {}],
    ['remote', { remote: true }],
    ['on-site', { remote: false }],
    ['employment types', { employmentTypes: ['CONTRACTOR', 'INTERN'] }],
    ['seniority mid (unclassified counted)', { seniorities: ['mid'] }],
    ['max years', { maxYearsExperience: 3 }],
    ['salary minimum in USD', { salaryMin: 100_000 }],
    ['salary required', { salaryRequired: true }],
    ['eligible countries', { eligibleCountries: ['AR'] }],
    [
      'eligible countries, worldwide excluded',
      { eligibleCountries: ['AR'], excludeWorldwide: true },
    ],
    ['posted within a week', { datePosted: 'week' }],
    ['hide stale', { hideStale: true }],
    [
      'free-text lists',
      { titleIncludes: ['React'], keywordExcludes: ['Java'] },
    ],
    ['location words', { locations: ['Lisbon'] }],
  ])(
    'filters as the dashboard does on the same postings: %s',
    async (_label, query) => {
      const feed = await new FeedWhereResolver(asService, rates).resolve(
        USER,
        query,
        now,
      );
      const dashboard = (
        await prisma.userJobState.findMany({
          where: feed.where,
          select: { posting_id: true },
        })
      )
        .map((row) => nameOf(row.posting_id))
        .sort();
      const onBoard = (await boardIds(boardService(), query))
        .map(nameOf)
        .filter((name) => PARITY.includes(name))
        .sort();

      expect(onBoard).toEqual(dashboard);
    },
  );

  it('the free-text lists name what they keep', async () => {
    expect(
      (
        await boardIds(boardService(), {
          titleIncludes: ['React'],
          keywordExcludes: ['Java'],
        })
      ).map(nameOf),
    ).toEqual(['par1', 'par5']);
    expect(
      (await boardIds(boardService(), { excludeCompanies: ['Stackwise'] })).map(
        nameOf,
      ),
    ).not.toContain('stack1');
  });

  it('stacks by company and reads the rest of a stack by its key', async () => {
    const service = boardService();
    const stacker = { titleIncludes: ['Stacker'] };

    const first = await service.getFeed({ ...stacker, stack: true, limit: 1 });
    expect(first).toMatchObject({
      total: 9,
      stackTotal: 2,
      page: 1,
      limit: 1,
      hasMore: true,
    });
    expect(first.stacks).toEqual([
      {
        key: 'stackwise',
        company: 'Stackwise',
        total: 7,
        postingIds: ['stack1', 'stack2', 'stack3', 'stack4', 'stack5'].map(
          (name) => ids[name],
        ),
      },
    ]);
    expect(first.items.map((item) => nameOf(item.postingId))).toEqual([
      'stack1',
      'stack2',
      'stack3',
      'stack4',
      'stack5',
    ]);
    const second = await service.getFeed({
      ...stacker,
      stack: true,
      limit: 1,
      page: 2,
    });
    expect(second.stacks?.map((stack) => [stack.key, stack.total])).toEqual([
      ['initech', 2],
    ]);
    expect(second.hasMore).toBe(false);

    const rest = await service.getFeed({
      ...stacker,
      stackKey: 'stackwise',
      limit: 5,
      page: 2,
    });
    expect(rest).toMatchObject({ total: 7, hasMore: false });
    expect(rest.stacks).toBeUndefined();
    expect(rest.items.map((item) => nameOf(item.postingId))).toEqual([
      'stack6',
      'stack7',
    ]);
  });

  it('counts the facets over the whole base, every job unscored', async () => {
    const service = boardService();
    const { facets } = await service.getFacets({});

    expect(facets.total).toBe((await boardIds(service)).length);
    expect(facets.matchTiers).toEqual({
      strong: 0,
      moderate: 0,
      weak: 0,
      unscored: facets.total,
    });
    expect(facets.companies).toEqual(
      expect.arrayContaining([
        { value: 'Age Co', count: 5 },
        { value: 'Stackwise', count: 4 },
        { value: 'Stackwise, Inc.', count: 3 },
      ]),
    );
    expect(facets.employmentTypes).toMatchObject({
      CONTRACTOR: 1,
      INTERN: 1,
      PARTTIME: 1,
    });
  });

  describe('the posting detail', () => {
    it('answers a board job with its full text and the seen time of its board', async () => {
      const { item } = await boardService().getPosting(ids.seenBoardYesterday);

      expect(item).toMatchObject({
        postingId: ids.seenBoardYesterday,
        isStale: false,
        providerLastSeenAt: daysAgo(1).toISOString(),
        state: { lastFoundAt: daysAgo(1).toISOString(), savedAt: null },
        match: null,
      });
      expect(item.job.description).toBe(LONG);
    });

    it.each(['paid', 'textUndescribed'])(
      'answers 404 JOB_NOT_FOUND for %s',
      async (name) => {
        await expect(
          boardService().getPosting(ids[name]),
        ).rejects.toMatchObject({ response: { code: 'JOB_NOT_FOUND' } });
      },
    );
  });

  it('has the latest-jobs index', async () => {
    const [index] = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname = 'user_content' AND indexname = 'job_postings_latest_idx'
    `;

    expect(index?.indexdef).toBe(
      'CREATE INDEX job_postings_latest_idx ON user_content.job_postings USING btree (COALESCE(posted_at, first_seen_at) DESC, id)',
    );
  });

  describe('board import into the inbox', () => {
    const importer = () =>
      new BoardImportService(asService, boardService(), new RunResultsWriter());
    /** The user's newest search run: the one view `all` shows. */
    const newestRun = (userId: string) =>
      prisma.jobSearchRun.findFirstOrThrow({
        where: { auth0_user_id: userId },
        orderBy: { created_at: 'desc' },
      });

    it("brings the board's latest jobs into an empty inbox in the board's order, found now, as the user's newest search", async () => {
      const userId = await importUser();
      const latest = await boardIds(boardService());

      expect(await importer().importBoard(userId, {})).toEqual({
        added: latest.length,
      });

      const run = await newestRun(userId);
      expect(run).toMatchObject({
        status: 'completed',
        queries: [],
        locations: [],
        postings_found: latest.length,
        new_postings: latest.length,
      });
      const inbox = await inboxOf(userId);
      expect(inbox.map((row) => row.posting_id)).toEqual(latest);
      expect(inbox.map((row) => row.relevance_rank)).toEqual(
        latest.map((_, rank) => rank),
      );
      for (const row of inbox) {
        expect(row).toMatchObject({
          last_run_id: run.id,
          seen_at: null,
          saved_at: null,
          match_overall: null,
        });
        expect(row.first_found_at.getTime()).toBe(row.last_found_at.getTime());
        expect(row.first_found_at.getTime()).toBe(run.started_at?.getTime());
      }
    });

    it("applies the board's filters, in the board's order", async () => {
      const userId = await importUser();
      const remote = await boardIds(boardService(), { remote: true });
      expect(remote.length).toBeGreaterThan(0);

      const result = await importer().importBoard(userId, { remote: true });

      expect(result).toEqual({ added: remote.length });
      expect((await inboxOf(userId)).map((row) => row.posting_id)).toEqual(
        remote,
      );
    });

    it('keeps the marks and score of a row already in the inbox, giving it the run and its place; a second import adds nothing', async () => {
      const userId = await importUser();
      const kept = await prisma.userJobState.create({
        data: {
          auth0_user_id: userId,
          posting_id: ids.par1,
          first_found_at: daysAgo(9),
          last_found_at: daysAgo(9),
          relevance_rank: 7,
          seen_at: daysAgo(8),
          saved_at: daysAgo(8),
          applied_at: daysAgo(7),
          match_overall: 82,
          match_tier: 'strong',
        },
      });
      const latest = await boardIds(boardService());
      expect(latest).toContain(ids.par1);

      expect(await importer().importBoard(userId, {})).toEqual({
        added: latest.length - 1,
      });
      expect(await importer().importBoard(userId, {})).toEqual({ added: 0 });

      const run = await newestRun(userId);
      expect(
        await prisma.userJobState.findUniqueOrThrow({ where: { id: kept.id } }),
      ).toEqual({
        ...kept,
        last_found_at: run.started_at,
        last_run_id: run.id,
        relevance_rank: latest.indexOf(ids.par1),
        updated_at: expect.any(Date) as Date,
      });
      expect(
        await prisma.userJobState.count({ where: { auth0_user_id: userId } }),
      ).toBe(latest.length);
    });

    it('adds no second row for a job on two sites the user applied to under the copy the board dropped, and leaves the job out when that copy is hidden', async () => {
      const latest = await boardIds(boardService());
      expect(latest).toContain(ids.dupBoard);
      expect(latest).not.toContain(ids.dupOpen);
      const applied = await importUser();
      const appliedRow = await prisma.userJobState.create({
        data: {
          auth0_user_id: applied,
          posting_id: ids.dupOpen,
          first_found_at: daysAgo(9),
          last_found_at: daysAgo(9),
          applied_at: daysAgo(7),
        },
      });
      const hidden = await importUser();
      await prisma.userJobState.create({
        data: {
          auth0_user_id: hidden,
          posting_id: ids.dupOpen,
          first_found_at: daysAgo(9),
          last_found_at: daysAgo(9),
          hidden_at: daysAgo(7),
        },
      });

      for (const userId of [applied, hidden]) {
        expect(await importer().importBoard(userId, {})).toEqual({
          added: latest.length - 1,
        });
        const inbox = (await inboxOf(userId)).map((row) => row.posting_id);
        expect(inbox).toHaveLength(latest.length);
        expect(inbox).toContain(ids.dupOpen);
        expect(inbox).not.toContain(ids.dupBoard);
      }
      // The applied copy is the row recorded: its marks stay.
      expect(
        await prisma.userJobState.findUniqueOrThrow({
          where: { id: appliedRow.id },
        }),
      ).toEqual({
        ...appliedRow,
        last_found_at: expect.any(Date) as Date,
        last_run_id: (await newestRun(applied)).id,
        relevance_rank: expect.any(Number) as number,
        updated_at: expect.any(Date) as Date,
      });
    });

    it('keeps the inbox within its cap: the import prunes the oldest plain rows in its transaction, never a kept one', async () => {
      const userId = await importUser();
      // A full inbox of an older search: plain rows of a paid source (never
      // on the board), the oldest one saved.
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description,
           description_complete, url, content_hash, search_words,
           first_seen_at, last_seen_at, updated_at)
        SELECT gen_random_uuid()::text, ${PAID}, 'cap-' || n, 'Engineer',
               'Cap Co', 'The text.', true, 'https://cap.example/' || n,
               'hash', ARRAY['engineer'],
               now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC',
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, ${FEED_MAX_POSTINGS}) AS n
      `;
      await prisma.$executeRaw`
        INSERT INTO "user_content"."user_job_states"
          (id, auth0_user_id, posting_id, first_found_at, last_found_at,
           relevance_rank, saved_at, updated_at)
        SELECT gen_random_uuid()::text, ${userId}, p.id,
               now() AT TIME ZONE 'UTC' - interval '5 days',
               now() AT TIME ZONE 'UTC' - interval '5 days',
               substring(p.external_id from 5)::int - 1,
               CASE WHEN p.external_id = ${`cap-${FEED_MAX_POSTINGS}`}
                    THEN now() AT TIME ZONE 'UTC' END,
               now() AT TIME ZONE 'UTC'
        FROM "user_content"."job_postings" p
        WHERE p.source = ${PAID} AND p.external_id LIKE 'cap-%'
      `;
      const latest = await boardIds(boardService());

      expect(await importer().importBoard(userId, {})).toEqual({
        added: latest.length,
      });

      const inbox = await prisma.userJobState.findMany({
        where: { auth0_user_id: userId },
        select: { posting_id: true, saved_at: true },
      });
      // The saved row stays beyond the cap.
      expect(inbox).toHaveLength(FEED_MAX_POSTINGS + 1);
      const kept = new Set(inbox.map((row) => row.posting_id));
      expect(latest.every((id) => kept.has(id))).toBe(true);
      expect(inbox.filter((row) => row.saved_at !== null)).toHaveLength(1);
      const plainLeft = await prisma.userJobState.count({
        where: {
          auth0_user_id: userId,
          saved_at: null,
          posting: { source: PAID },
        },
      });
      expect(plainLeft).toBe(FEED_MAX_POSTINGS - latest.length);
    });

    it('skips a posting deleted between the board read and the insert, inserting the others', async () => {
      const userId = await importUser();
      const latest = await boardIds(boardService());
      const gone = 'a7f3c1de-0000-4000-8000-000000000000';
      const board = boardService();
      jest.spyOn(board, 'orderedIds').mockResolvedValue({
        ids: [latest[0], gone, ...latest.slice(1)],
        copies: {},
      });

      expect(
        await new BoardImportService(
          asService,
          board,
          new RunResultsWriter(),
        ).importBoard(userId, {}),
      ).toEqual({ added: latest.length });

      const inbox = await inboxOf(userId);
      expect(inbox.map((row) => row.posting_id)).toEqual(latest);
      // Places count the recorded jobs, as in a search run.
      expect(inbox.map((row) => row.relevance_rank)).toEqual(
        latest.map((_, rank) => rank),
      );
    });

    it('answers 409 SEARCH_IN_PROGRESS while a search runs, writing nothing: that search keeps the All view', async () => {
      const userId = await importUser();
      const running = await prisma.jobSearchRun.create({
        data: { auth0_user_id: userId, status: 'running', queries: ['qa'] },
      });

      await expect(importer().importBoard(userId, {})).rejects.toMatchObject({
        response: {
          code: 'SEARCH_IN_PROGRESS',
          details: { runId: running.id },
        },
      });
      expect(await inboxOf(userId)).toEqual([]);
      expect((await newestRun(userId)).id).toBe(running.id);
    });

    it('leaves the newest search to one started while the board was read', async () => {
      const userId = await importUser();
      const latest = await boardIds(boardService());
      const board = boardService();
      let search = '';
      jest.spyOn(board, 'orderedIds').mockImplementation(async () => {
        // Started and ended while the board was read.
        search = (
          await prisma.jobSearchRun.create({
            data: {
              auth0_user_id: userId,
              status: 'completed',
              queries: ['qa'],
              started_at: new Date(),
              finished_at: new Date(),
            },
          })
        ).id;
        return { ids: latest, copies: {} };
      });

      await new BoardImportService(
        asService,
        board,
        new RunResultsWriter(),
      ).importBoard(userId, {});

      const runs = await prisma.jobSearchRun.findMany({
        where: { auth0_user_id: userId },
        orderBy: { created_at: 'desc' },
      });
      expect(runs.map((run) => run.id)[0]).toBe(search);
      expect(runs).toHaveLength(2);
    });

    it('answers 404 ACCOUNT_NOT_FOUND for a user with no account row, writing nothing', async () => {
      const nobody = `${USER}-nobody`;

      await expect(importer().importBoard(nobody, {})).rejects.toMatchObject({
        response: { code: 'ACCOUNT_NOT_FOUND' },
      });
      expect(
        await prisma.userJobState.count({ where: { auth0_user_id: nobody } }),
      ).toBe(0);
    });
  });

  describe('visitor searches (stub job sites, the real search service)', () => {
    const client = { ip: '198.51.100.9', userAgent: 'Mozilla/5.0 (visitor)' };
    const deferred = () => {
      let resolve!: (listings: JobListing[]) => void;
      const promise = new Promise<JobListing[]>((res) => (resolve = res));
      return { promise, resolve };
    };
    const job = (
      source: string,
      id: string,
      data: Partial<JobListing> = {},
    ): JobListing => ({
      id,
      source,
      title: `React Developer ${id}`,
      company: `Company ${id}`,
      description: LONG,
      url: `https://${source}.example/${RUN}/${id}`,
      location: 'Buenos Aires',
      country: 'AR',
      isRemote: false,
      postedDate: daysAgo(2),
      ...data,
    });

    /** A job site answering at once (on-site jobs in AR, two remote). */
    class FastSite implements JobProvider {
      readonly source = FAST;
      readonly search = jest.fn((query: SearchQuery) =>
        Promise.resolve([
          job(FAST, `${query.query}-1`, { postedDate: daysAgo(1) }),
          job(FAST, `${query.query}-2`, {
            isRemote: true,
            remoteScope: 'worldwide',
            location: 'Remote',
            country: undefined,
            postedDate: daysAgo(3),
          }),
          job(FAST, `${query.query}-3`, { postedDate: daysAgo(4) }),
          job(FAST, `${query.query}-4`, { postedDate: daysAgo(5) }),
          job(FAST, `${query.query}-untexted`, { description: '' }),
        ]),
      );
      getJob = () => Promise.resolve(null);
    }

    /** A job site that answers only when the test says so. */
    class SlowSite implements JobProvider {
      readonly source = SLOW;
      readonly calls: Array<ReturnType<typeof deferred>> = [];
      readonly search = jest.fn((query: SearchQuery) => {
        const call = deferred();
        this.calls.push(call);
        void query;
        return call.promise;
      });
      getJob = () => Promise.resolve(null);
    }

    /** A site like Careerjet: the end user and a Location are required. */
    class EndUserSite implements JobProvider {
      readonly source = END_USER;
      readonly requiresClient = true;
      readonly supportedSearchFilters = ['country'] as const;
      readonly search = jest.fn(
        (query: SearchQuery, options?: ProviderCallOptions) =>
          Promise.resolve(
            options?.client
              ? [job(END_USER, `${query.query}-${query.filters?.country}`)]
              : [],
          ),
      );
      canSearch(query: SearchQuery, context: SearchPlanContext): boolean {
        return context.hasClient && query.filters?.country === 'AR';
      }
      getJob = () => Promise.resolve(null);
    }

    /** A warm board site: it answers from the stored board postings. */
    class WarmBoardSite implements JobProvider {
      readonly source = BOARD;
      readonly paging = { pageSize: 50, maxPages: 1 };
      readonly searchPage = jest.fn(async (): Promise<ProviderPage> => {
        const rows = await prisma.jobPosting.findMany({
          where: { id: { in: [ids.seenBoardYesterday, ids.stack1] } },
          orderBy: { external_id: 'asc' },
        });
        return {
          listings: rows.map(postingToListing),
          postings: rows,
          hasMore: false,
        };
      });
      readonly search = jest.fn(async (query: SearchQuery) => {
        const page = await this.searchPage();
        void query;
        return page.listings;
      });
      getJob = () => Promise.resolve(null);
    }

    function searchService(providers: JobProvider[]): JobSearchService {
      const registry = new ProviderRegistry();
      providers.forEach((provider) => registry.register(provider));
      return new JobSearchService(
        registry,
        new DeduplicationService(),
        new JobPostingsService(asService, logger, rates),
        new ProviderQueryLogService(asService),
        logger,
      );
    }

    function boardOver(search: JobSearchService): JobBoardFeedService {
      return new JobBoardFeedService(
        asService,
        search,
        new DeduplicationService(),
        new JobCacheService(asService, logger),
        new JobBoardWhereResolver(asService, rates),
        {} as SalaryOptionsService,
      );
    }

    const externalIds = async (postingIds: string[]): Promise<string[]> => {
      const rows = await prisma.jobPosting.findMany({
        where: { id: { in: postingIds } },
        select: { id: true, external_id: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row.external_id]));
      return postingIds.map((id) => byId.get(id) ?? id);
    };

    async function waitForLog(source: string, entries: number) {
      for (let tries = 0; tries < 100; tries += 1) {
        const count = await prisma.providerQueryFetch.count({
          where: { source },
        });
        if (count >= entries) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`${source} never logged ${entries} searches`);
    }

    it('answers 2 words in 2 countries within about 3.5 s with what it has; a later request gets the slow site from the query log, with no second call', async () => {
      const fast = new FastSite();
      const slow = new SlowSite();
      const board = boardOver(searchService([fast, slow]));
      const query: JobBoardFeedQueryDto = {
        q: ['ux designer', 'ui designer'],
        where: ['AR', 'BR'],
        limit: 50,
      };

      const start = performance.now();
      const first = await board.getFeed(query, client);
      const elapsed = performance.now() - start;

      console.info(
        `Board search, 2 words x 2 countries, one site slow: first answer in ${elapsed.toFixed(0)} ms`,
      );
      expect(elapsed).toBeGreaterThanOrEqual(BOARD_SEARCH_WAIT_MS - 50);
      expect(elapsed).toBeLessThan(3500);
      expect(first.search).toEqual({
        pending: true,
        degraded: false,
        unavailable: false,
      });
      expect(slow.search).toHaveBeenCalledTimes(4);
      expect(fast.search).toHaveBeenCalledTimes(4);
      const fromFast = await externalIds(
        first.items.map((item) => item.postingId),
      );
      expect(fromFast.length).toBeGreaterThan(0);
      expect(fromFast.every((name) => name.startsWith('u'))).toBe(true);

      slow.calls.forEach((call, n) =>
        call.resolve([
          job(SLOW, `slow-${n}`, {
            isRemote: true,
            remoteScope: 'worldwide',
            location: 'Remote',
            country: undefined,
            postedDate: daysAgo(1.5),
          }),
        ]),
      );
      await waitForLog(SLOW, 4);

      const second = await board.getFeed(query, client);

      expect(second.search.pending).toBe(false);
      expect(
        (await externalIds(second.items.map((item) => item.postingId)))
          .filter((name) => name.startsWith('slow-'))
          .sort(),
      ).toEqual(['slow-0', 'slow-1', 'slow-2', 'slow-3']);
      expect(slow.search).toHaveBeenCalledTimes(4);
      expect(fast.search).toHaveBeenCalledTimes(4);
    });

    it('answers a warm board site from its stored postings in the first answer, writing no job_postings row', async () => {
      const warm = new WarmBoardSite();
      const board = boardOver(searchService([warm]));
      const xmins = () =>
        prisma.$queryRaw<Array<{ id: string; xmin: string }>>`
          SELECT id, xmin::text FROM "user_content"."job_postings"
          WHERE id = ANY(${[ids.seenBoardYesterday, ids.stack1]}::text[])
          ORDER BY id
        `;
      const before = await xmins();

      const feed = await board.getFeed({ q: ['engineer'] }, client);

      expect(feed.search.pending).toBe(false);
      expect(feed.items.map((item) => nameOf(item.postingId)).sort()).toEqual([
        'seenBoardYesterday',
        'stack1',
      ]);
      expect(await xmins()).toEqual(before);
    });

    it('asks a site that needs the end user only with a Location and the visitor; polls without the visitor show what it logged', async () => {
      const endUser = new EndUserSite();
      const board = boardOver(searchService([endUser]));
      const names = async (feed: { items: Array<{ postingId: string }> }) =>
        externalIds(feed.items.map((item) => item.postingId));

      expect(
        await names(await board.getFeed({ q: ['nurse'] }, client)),
      ).toEqual([]);
      expect(
        await names(await board.getFeed({ q: ['nurse'], where: ['AR'] })),
      ).toEqual([]);
      expect(endUser.search).not.toHaveBeenCalled();
      expect(
        await prisma.providerQueryFetch.count({ where: { source: END_USER } }),
      ).toBe(0);

      const withVisitor = await board.getFeed(
        { q: ['nurse'], where: ['AR'] },
        client,
      );
      const poll = await board.getFeed({ q: ['nurse'], where: ['AR'] });

      expect(await names(withVisitor)).toEqual(['nurse-AR']);
      expect(await names(poll)).toEqual(['nurse-AR']);
      expect(endUser.search).toHaveBeenCalledTimes(1);
      expect(endUser.search).toHaveBeenCalledWith(
        { query: 'nurse', filters: { country: 'AR' } },
        expect.objectContaining({ client }),
      );
    });

    it('restricts the feed to what the search found, applies the filters on top, never lists a posting without its text, and pages the same once nothing is pending', async () => {
      const board = boardOver(searchService([new FastSite()]));
      const query: JobBoardFeedQueryDto = { q: ['qa analyst'] };

      const all = await board.getFeed({ ...query, limit: 50 });
      expect(all.search.pending).toBe(false);
      expect(
        await externalIds(all.items.map((item) => item.postingId)),
      ).toEqual([
        'qa analyst-1',
        'qa analyst-2',
        'qa analyst-3',
        'qa analyst-4',
      ]);

      const remote = await board.getFeed({ ...query, remote: true });
      expect(
        await externalIds(remote.items.map((item) => item.postingId)),
      ).toEqual(['qa analyst-2']);

      const relevance = await board.getFeed({ ...query, sort: 'relevance' });
      expect(
        await externalIds(relevance.items.map((item) => item.postingId)),
      ).toEqual([
        'qa analyst-1',
        'qa analyst-2',
        'qa analyst-3',
        'qa analyst-4',
      ]);

      const pages = async () => [
        (await board.getFeed({ ...query, limit: 3, page: 1 })).items,
        (await board.getFeed({ ...query, limit: 3, page: 2 })).items,
      ];
      const once = await pages();
      const again = await pages();
      expect(again.map((page) => page.map((item) => item.postingId))).toEqual(
        once.map((page) => page.map((item) => item.postingId)),
      );
      expect(once.flat()).toHaveLength(4);
    });

    it("imports a board search's jobs in the order the search found them, its filters on top, never one without its text", async () => {
      const importer = new BoardImportService(
        asService,
        boardOver(searchService([new FastSite()])),
        new RunResultsWriter(),
      );
      const all = await importUser();
      const remote = await importUser();

      expect(await importer.importBoard(all, { q: ['import qa'] })).toEqual({
        added: 4,
      });
      expect(
        await importer.importBoard(remote, { q: ['import qa'], remote: true }),
      ).toEqual({ added: 1 });

      const namesOf = async (userId: string) =>
        externalIds((await inboxOf(userId)).map((row) => row.posting_id));
      expect(await namesOf(all)).toEqual([
        'import qa-1',
        'import qa-2',
        'import qa-3',
        'import qa-4',
      ]);
      expect(await namesOf(remote)).toEqual(['import qa-2']);
    });

    it('joins the facets to the running call of the feed when both carry remote (one call, the same search)', async () => {
      const slow = new SlowSite();
      const board = boardOver(searchService([slow]));
      const query = { q: ['data engineer'], remote: true };
      const logged = await prisma.providerQueryFetch.count({
        where: { source: SLOW },
      });

      const [feed, facets] = await Promise.all([
        board.getFeed(query, client),
        board.getFacets(query, client),
      ]);

      expect([feed.search.pending, facets.search.pending]).toEqual([
        true,
        true,
      ]);
      expect(slow.search).toHaveBeenCalledTimes(1);
      expect(slow.search).toHaveBeenCalledWith(
        { query: 'data engineer', filters: { remote: true } },
        expect.objectContaining({ client }),
      );
      slow.calls.forEach((call) => call.resolve([]));
      await waitForLog(SLOW, logged + slow.calls.length);
    });
  });

  describe('the latest jobs over 300,000 postings (timing and row counts)', () => {
    it('walks job_postings_latest_idx newest first with no sort, in under 200 ms', async () => {
      // 1,000 boards read 0 to 19 days ago (a quarter of them 15 or more,
      // so their jobs are unseen); 270,000 board jobs posted 0 to 39 days
      // ago, last returned by a search 30 days ago, about 5% waiting for
      // their text, each listed by one board; 30,000 jobs of a paid source.
      // The moduli (40, 19, 997) share no factor, so the skipped jobs are
      // spread over every day instead of bunched on one.
      await prisma.$executeRaw`
        INSERT INTO "user_content"."company_boards"
          (id, site, slug, slug_key, status, origin, last_read_at, updated_at)
        SELECT gen_random_uuid()::text, ${BULK_BOARD}, 'b' || n, 'b' || n,
               'active', 'list', now() - make_interval(days => n % 20),
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 1000) AS n
      `;
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description,
           description_complete, url, posted_at, seniority, content_hash,
           search_words, first_seen_at, last_seen_at, updated_at)
        SELECT gen_random_uuid()::text,
               CASE WHEN n <= 270000 THEN ${BULK_BOARD} ELSE ${BULK_PAID} END,
               'bulk-' || n, 'Engineer', 'Bulk ' || (n % 5000),
               CASE WHEN n <= 270000 AND n % 19 = 0 THEN '' ELSE 'The text.' END,
               NOT (n <= 270000 AND n % 19 = 0),
               'https://jobs.example/' || n,
               now() AT TIME ZONE 'UTC'
                 - make_interval(days => n % 40, mins => n % 1440),
               'mid', 'hash', ARRAY['engineer'],
               now() AT TIME ZONE 'UTC' - interval '40 days',
               now() AT TIME ZONE 'UTC'
                 - CASE WHEN n <= 270000 THEN interval '30 days'
                        ELSE interval '1 day' END,
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 300000) AS n
      `;
      await prisma.$executeRaw`ANALYZE "user_content"."company_boards"`;
      await prisma.$executeRaw`
        INSERT INTO "user_content"."board_listings" (board_id, posting_id)
        SELECT b.id, p.id
        FROM "user_content"."job_postings" p
        JOIN "user_content"."company_boards" b
          ON b.site = ${BULK_BOARD}
         AND b.slug_key = 'b' || (1 + substring(p.external_id FROM 6)::int % 997)
        WHERE p.source = ${BULK_BOARD}
      `;
      for (const table of [
        'job_postings',
        'board_listings',
        'company_boards',
      ]) {
        await prisma.$executeRawUnsafe(`ANALYZE "user_content"."${table}"`);
      }

      const sql = latestJobsSql([BULK_BOARD], new Date());
      const [row] = await prisma.$queryRaw<
        Array<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown> }> }>
      >(Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`);
      const nodes = planNodes(row['QUERY PLAN'][0].Plan);
      const walk = nodes.find(
        (node) => node['Index Name'] === 'job_postings_latest_idx',
      );
      const probes = nodes.filter(
        (node) => node['Relation Name'] === 'board_listings',
      );
      const describeNode = (node: Record<string, unknown>): string =>
        [
          typeof node['Node Type'] === 'string' ? node['Node Type'] : '',
          typeof node['Index Name'] === 'string'
            ? `on ${node['Index Name']}`
            : '',
          `rows ${Number(node['Actual Rows'])}`,
          `loops ${Number(node['Actual Loops'])}`,
          node['Rows Removed by Filter'] === undefined
            ? ''
            : `removed by filter ${Number(node['Rows Removed by Filter'])}`,
        ]
          .filter((part) => part !== '')
          .join(' ');
      console.info(
        `Latest jobs EXPLAIN (ANALYZE) on 300,000 postings: ${nodes.map(describeNode).join(' | ')}`,
      );
      for (const probe of probes) {
        expect([probe['Node Type'], probe['Index Name']]).toEqual([
          expect.stringMatching(/^Index (Only )?Scan$/),
          'board_listings_posting_id_idx',
        ]);
      }
      expect(walk).toBeDefined();
      // 2,000 kept and one more that only says more jobs match.
      expect(walk?.['Actual Rows']).toBe(2001);
      expect(nodes.map((node) => node['Node Type'])).not.toContain('Sort');
      expect(
        nodes.map((node) => node['Node Type']).includes('Incremental Sort'),
      ).toBe(false);

      const times: number[] = [];
      for (let run = 0; run < 7; run += 1) {
        const start = performance.now();
        const rows = await prisma.$queryRaw<unknown[]>(
          latestJobsSql([BULK_BOARD], new Date()),
        );
        times.push(performance.now() - start);
        expect(rows).toHaveLength(2001);
      }
      const feedTimes: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        // A new service each time: its cache is empty.
        const start = performance.now();
        const feed = await boardService([BULK_BOARD]).getFeed({ stack: true });
        feedTimes.push(performance.now() - start);
        expect(feed.total).toBe(2000);
        expect(feed).toMatchObject({ baseCapped: true, baseTotal: 2000 });
      }
      // The board stats count the whole visible set, past the list's cap.
      const statsStart = performance.now();
      const stats = await statsService([BULK_BOARD]).stats();
      const statsMs = performance.now() - statsStart;
      const [recount] = await prisma.$queryRaw<
        Array<{ jobs: number; companies: number }>
      >(Prisma.sql`
        SELECT count(*)::int AS jobs, count(DISTINCT p.company)::int AS companies
        FROM "user_content"."job_postings" p
        WHERE ${boardVisibleSql('p', [BULK_BOARD], new Date())}
      `);
      console.info(
        `Board stats on 300,000 postings: ${stats.jobs} jobs from ${stats.companies} companies, counted in ${statsMs.toFixed(0)} ms`,
      );
      expect(stats.jobs).toBe(recount.jobs);
      expect(stats.jobs).toBeGreaterThan(2000);
      // Generous: about 1.5 s on this seed; a regression shows long before the 30 s statement timeout.
      expect(statsMs).toBeLessThan(10_000);
      // "Bulk 0" to "Bulk 4999": one key each.
      expect(stats.companies).toBe(recount.companies);
      const median = (values: number[]) =>
        [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
      console.info(
        `Latest jobs on 300,000 postings: base read median of 7 ${median(times).toFixed(1)} ms (${times.map((ms) => ms.toFixed(1)).join(', ')}); a first stacked page with an empty cache, median of 5 ${median(feedTimes).toFixed(1)} ms`,
      );
      expect(median(times)).toBeLessThan(200);
    });
  });
});
