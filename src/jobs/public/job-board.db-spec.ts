/**
 * Real-database checks of the public job board's latest jobs
 * (`job-board-feed.service.ts`): the base rule (public-board sources
 * only, a description, not expired, posted within 30 days with an undated
 * posting counted from its first-seen date, seen within 14 days by the
 * seen rule), cross-site duplicates shown once, the dashboard's posting
 * filters with the same meaning, sorts, company stacks, facets, the
 * detail's 404s, the latest-jobs index; and on 300,000 postings the base
 * read walks `job_postings_latest_idx` with no sort, in under 200 ms.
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
import type { SalaryOptionsService } from '../dashboard/feed/salary-options.service';
import { JobCacheService } from '../shared/cache/job-cache.service';
import { ExchangeRatesService } from '../shared/currency/exchange-rates.service';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import type { JobSearchService } from '../shared/services/job-search.service';
import type { JobBoardFeedQueryDto } from './dto/job-board-query.dto';
import { JobBoardFeedService, latestJobsSql } from './job-board-feed.service';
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
const SOURCES = [BOARD, OPEN, EXCERPT, PAID, BULK_BOARD, BULK_PAID];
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

    // The age rule (seen by a search a day ago).
    const age = { source: OPEN, company: 'Age Co' };
    await posting('ageP10', { ...age, postedDaysAgo: 10 });
    await posting('ageP31', { ...age, postedDaysAgo: 31 });
    await posting('ageU9', {
      ...age,
      postedDaysAgo: null,
      firstSeenDaysAgo: 9,
    });
    await posting('ageU31', {
      ...age,
      postedDaysAgo: null,
      firstSeenDaysAgo: 31,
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

  afterAll(async () => {
    // Cascades to its job states.
    await prisma.appUser.deleteMany({ where: { auth0_user_id: USER } });
    // Cascades to their listings.
    await prisma.jobPosting.deleteMany({ where: { source: { in: SOURCES } } });
    await prisma.companyBoard.deleteMany({
      where: { site: { in: [BOARD, BULK_BOARD] } },
    });
    await prisma.$disconnect();
  });

  describe('the base rule', () => {
    let base: string[];

    beforeAll(async () => {
      base = (await boardIds(boardService())).map(nameOf);
    });

    it('keeps a posting posted within 30 days, an undated one by its first-seen date, and drops the expired', () => {
      expect(base).toEqual(
        expect.arrayContaining(['ageP10', 'ageU9', 'ageExpiresLater']),
      );
      for (const out of ['ageP31', 'ageU31', 'ageExpired']) {
        expect(base).not.toContain(out);
      }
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
      ]);
    });
  });

  it('sorts by found (posted, else first seen) and by posted (undated last)', async () => {
    const service = boardService();
    const age = { companies: ['Age Co'] };

    expect((await boardIds(service, age)).map(nameOf)).toEqual([
      'ageExpiresLater',
      'ageU9',
      'ageP10',
    ]);
    expect(
      (await boardIds(service, { ...age, sort: 'posted' })).map(nameOf),
    ).toEqual(['ageExpiresLater', 'ageP10', 'ageU9']);
    // Without search words, relevance is found.
    expect(
      (await boardIds(service, { ...age, sort: 'relevance' })).map(nameOf),
    ).toEqual(['ageExpiresLater', 'ageU9', 'ageP10']);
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
    const facets = await service.getFacets({});

    expect(facets.total).toBe((await boardIds(service)).length);
    expect(facets.matchTiers).toEqual({
      strong: 0,
      moderate: 0,
      weak: 0,
      unscored: facets.total,
    });
    expect(facets.companies).toEqual(
      expect.arrayContaining([
        { value: 'Age Co', count: 3 },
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

      const sql = latestJobsSql([BULK_BOARD], new Date(), 30);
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
      expect(walk?.['Actual Rows']).toBe(2000);
      expect(nodes.map((node) => node['Node Type'])).not.toContain('Sort');
      expect(
        nodes.map((node) => node['Node Type']).includes('Incremental Sort'),
      ).toBe(false);

      const times: number[] = [];
      for (let run = 0; run < 7; run += 1) {
        const start = performance.now();
        const rows = await prisma.$queryRaw<unknown[]>(
          latestJobsSql([BULK_BOARD], new Date(), 30),
        );
        times.push(performance.now() - start);
        expect(rows).toHaveLength(2000);
      }
      const feedTimes: number[] = [];
      for (let run = 0; run < 5; run += 1) {
        // A new service each time: its cache is empty.
        const start = performance.now();
        const feed = await boardService([BULK_BOARD]).getFeed({ stack: true });
        feedTimes.push(performance.now() - start);
        expect(feed.total).toBe(2000);
      }
      const median = (values: number[]) =>
        [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
      console.info(
        `Latest jobs on 300,000 postings: base read median of 7 ${median(times).toFixed(1)} ms (${times.map((ms) => ms.toFixed(1)).join(', ')}); a first stacked page with an empty cache, median of 5 ${median(feedTimes).toFixed(1)} ms`,
      );
      expect(median(times)).toBeLessThan(200);
    });
  });
});
