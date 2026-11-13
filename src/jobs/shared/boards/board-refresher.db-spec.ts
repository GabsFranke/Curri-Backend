/**
 * Real-database passes of the board refresher, one site at a time, with
 * the real readers over fake HTTP clients that answer from the provider
 * fixtures: a board read whole on its first read, then listed (a bulk edit
 * read whole again, an unchanged board written nowhere), a 404 board, an
 * empty one, a failure retried at the end of the pass, a throttle paused
 * and read again, a job closed after two missed reads (its posting
 * expired), a SmartRecruiters posting shared by two boards, a quarantined
 * board skipped, and a failed description parked for the rest of the pass
 * and tried again after the next list read.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/boards --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random site names and is deleted
 * afterwards. No job board is called.
 */
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { PrismaService } from '../../../database/prisma.service';
import { JobProviderError } from '../errors/job-errors';
import {
  BackgroundLeaseService,
  BoardLeaseLostError,
} from './background-lease.service';
import { BoardPostingsStore } from './board-postings.store';
import {
  BOARD_FAILED_RETRY_AFTER_MS,
  BoardRefresher,
  type SitePassSummary,
} from './board-refresher.service';
import { BoardRegistryService } from './board-registry.service';
import type { BoardSite } from './board-sites';
import { BoardWriteQueue } from './board-write-queue';
import { CurrencyRatesReader } from './currency-rates.reader';
import { AshbyReader } from './readers/ashby.reader';
import type {
  BoardHttpClient,
  BoardIndexClients,
} from './readers/board-index-clients';
import type { BoardReader } from './readers/board-reader';
import { GreenhouseReader } from './readers/greenhouse.reader';
import { LeverReader } from './readers/lever.reader';
import { SmartRecruitersReader } from './readers/smartrecruiters.reader';

const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: mockWarn,
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

const DB_URL = process.env.JOBS_BOARDS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARDS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const SITE_PREFIX = `zz-refresh-test-${RUN}`;
const DAY = 24 * 60 * 60 * 1000;

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(
      join(__dirname, '..', 'providers', 'fixtures', `${name}.json`),
      'utf8',
    ),
  ) as T;
}
type Json = Record<string, unknown>;
const GITLAB_LIST = fixture<{ jobs: Json[] }>('greenhouse-gitlab-list');
const GITLAB_CONTENT = fixture<{ jobs: Json[] }>('greenhouse-gitlab-content');
const SPOTIFY = fixture<Json[]>('lever-spotify');
const SERVICENOW = fixture<{ content: Json[] }>(
  'smartrecruiters-servicenow-all',
);
const SR_DETAIL = fixture<Json>('smartrecruiters-servicenow-posting');

/** What a fake client answers: a body, or an error to throw. */
type Route = (path: string, params: Record<string, string>) => unknown;

/** A fake HTTP client: every call is recorded and answered by `route`. */
class FakeClient implements BoardHttpClient {
  readonly calls: Array<{ path: string; params: Record<string, string> }> = [];
  route: Route = () => new Error('no route');

  constructor(private readonly usage: { requests: number; bytes: number }) {}

  get<T>(path: string, params: Record<string, string>): Promise<T> {
    this.calls.push({ path, params });
    this.usage.requests += 1;
    const answer = this.route(path, params);
    if (answer instanceof Error) {
      return Promise.reject(answer);
    }
    this.usage.bytes += JSON.stringify(answer).length;
    return Promise.resolve(answer as T);
  }
}

/** A refresher over the test sites: its pauses are recorded, its clock is set by the test. */
class TestRefresher extends BoardRefresher {
  readonly sleeps: number[] = [];
  clock = Date.now();
  readonly bySite = new Map<string, BoardReader>();

  protected now(): Date {
    return new Date(this.clock);
  }

  protected sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    return Promise.resolve();
  }

  protected readerFor(site: BoardSite): BoardReader {
    return this.bySite.get(site)!;
  }
}

class TestLease extends BackgroundLeaseService {
  protected readonly leaseName = `board-refresh-test-${RUN}`;
}

function notFound(): JobProviderError {
  return new JobProviderError('x', 'http', 'HTTP 404', { status: 404 });
}

describe('board refresher passes on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const asService = prisma as unknown as PrismaService;
  const registry = new BoardRegistryService(asService);
  const store = new BoardPostingsStore(asService);
  const lease = new TestLease(asService);
  const queue = new BoardWriteQueue(lease);
  const usage = {
    greenhouse: { requests: 0, bytes: 0 },
    lever: { requests: 0, bytes: 0 },
    ashby: { requests: 0, bytes: 0 },
    smartrecruiters: { requests: 0, bytes: 0 },
  };
  const http = {
    greenhouse: new FakeClient(usage.greenhouse),
    lever: new FakeClient(usage.lever),
    leverEu: new FakeClient(usage.lever),
    ashby: new FakeClient(usage.ashby),
    smartrecruiters: new FakeClient(usage.smartrecruiters),
  };
  const clients = { ...http, usage } as unknown as BoardIndexClients;
  const refresher = new TestRefresher(
    registry,
    store,
    queue,
    new CurrencyRatesReader(asService),
    new GreenhouseReader(clients),
    new LeverReader(clients),
    new AshbyReader(clients),
    new SmartRecruitersReader(clients),
  );

  const GH = `${SITE_PREFIX}-greenhouse` as BoardSite;
  const LV = `${SITE_PREFIX}-lever` as BoardSite;
  const SR = `${SITE_PREFIX}-smartrecruiters` as BoardSite;
  refresher.bySite.set(GH, new GreenhouseReader(clients));
  refresher.bySite.set(LV, new LeverReader(clients));
  refresher.bySite.set(SR, new SmartRecruitersReader(clients));

  async function addBoards(site: BoardSite, slugs: string[]): Promise<void> {
    await queue.run((tx) =>
      registry.addBoards(
        tx,
        site,
        slugs.map((slug) => ({
          slug,
          origin: 'crawl' as const,
          companyName: slug,
          companyNameSource: 'slug' as const,
        })),
      ),
    );
  }

  async function boards(site: BoardSite) {
    return prisma.$queryRaw<
      Array<{
        slug: string;
        status: string;
        open_jobs: number | null;
        consecutive_failures: number;
        unfinished_reads: number;
        company_name: string;
      }>
    >`
      SELECT slug, status, open_jobs, consecutive_failures, unfinished_reads,
             company_name
      FROM "user_content"."company_boards" WHERE site = ${site}
      ORDER BY slug
    `;
  }

  function pass(site: BoardSite): Promise<SitePassSummary> {
    return refresher.runSite(site, {
      stopAt: new Date(Date.now() + 20 * 60 * 60 * 1000),
    });
  }

  beforeAll(async () => {
    expect(await lease.acquire(`run-${RUN}`)).not.toBeNull();
  });

  afterAll(async () => {
    const like = `${SITE_PREFIX}%`;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."company_boards" WHERE site LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."job_postings" WHERE source LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."board_index_sites" WHERE site LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."background_leases"
      WHERE name = ${`board-refresh-test-${RUN}`}
    `;
    await prisma.$disconnect();
  });

  beforeEach(() => {
    for (const client of Object.values(http)) {
      client.calls.length = 0;
    }
    refresher.sleeps.length = 0;
    mockWarn.mockClear();
  });

  describe('Greenhouse', () => {
    const GITLAB = '/v1/boards/gitlab/jobs';
    let list: { jobs: Json[] } = GITLAB_LIST;
    let content: { jobs: Json[] } = GITLAB_CONTENT;
    let flakyFailures = 1;
    let throttles = 1;

    beforeAll(async () => {
      await addBoards(GH, [
        'gitlab',
        'curri-no-such-board',
        'flaky',
        'throttled',
        'stuck',
      ]);
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards" SET unfinished_reads = 2
        WHERE site = ${GH} AND slug = 'stuck'
      `;
      http.greenhouse.route = (path, params) => {
        if (path === GITLAB) {
          return params.content === 'true' ? content : list;
        }
        if (path.startsWith(`${GITLAB}/`)) {
          const id = path.slice(GITLAB.length + 1);
          return (
            content.jobs.find((job) => String(job.id) === id) ?? notFound()
          );
        }
        if (path === '/v1/boards/flaky/jobs') {
          if (flakyFailures > 0) {
            flakyFailures -= 1;
            return new JobProviderError(
              'greenhouse',
              'http',
              'Greenhouse API error: HTTP 503',
              { status: 503 },
            );
          }
          return { jobs: [] };
        }
        if (path === '/v1/boards/throttled/jobs') {
          if (throttles > 0) {
            throttles -= 1;
            return new JobProviderError('greenhouse', 'rate_limited', 'x', {
              status: 429,
              retryAfterMs: 120_000,
            });
          }
          return {
            jobs: [
              {
                ...GITLAB_CONTENT.jobs[0],
                id: 1,
                absolute_url:
                  'https://job-boards.greenhouse.io/throttled/jobs/1',
              },
            ],
          };
        }
        return notFound();
      };
    });

    it('a first pass: whole board, 404, empty, a failure retried, a throttle paused, a quarantined board skipped', async () => {
      const summary = await pass(GH);

      expect(http.greenhouse.calls.map((call) => call.path)).toEqual([
        // Pending boards by slug: none has captures.
        '/v1/boards/curri-no-such-board/jobs',
        '/v1/boards/flaky/jobs',
        GITLAB,
        '/v1/boards/throttled/jobs',
        '/v1/boards/throttled/jobs',
        // The failed board once more, at the end.
        '/v1/boards/flaky/jobs',
      ]);
      expect(http.greenhouse.calls[2].params).toEqual({ content: 'true' });
      expect(refresher.sleeps).toEqual([120_000, expect.any(Number) as number]);
      expect(refresher.sleeps[1]).toBeGreaterThan(
        BOARD_FAILED_RETRY_AFTER_MS - 60_000,
      );
      expect(summary).toMatchObject({
        boards: 4,
        withJobs: 2,
        empty: 1,
        notFound: 1,
        failed: 0,
        jobs: 216,
        added: 216,
        pauses: 1,
        waiting: 0,
      });
      expect(await boards(GH)).toEqual([
        expect.objectContaining({
          slug: 'curri-no-such-board',
          status: 'missing',
        }),
        expect.objectContaining({
          slug: 'flaky',
          status: 'empty',
          consecutive_failures: 0,
        }),
        expect.objectContaining({
          slug: 'gitlab',
          status: 'active',
          open_jobs: 215,
          company_name: 'GitLab',
        }),
        expect.objectContaining({
          slug: 'stuck',
          status: 'pending',
          unfinished_reads: 2,
        }),
        expect.objectContaining({
          slug: 'throttled',
          status: 'active',
          unfinished_reads: 0,
        }),
      ]);
      expect(mockWarn.mock.calls.map(([line]) => String(line))).toEqual(
        expect.arrayContaining([
          expect.stringContaining(
            'board "stuck" skipped: two reads never finished',
          ),
          'Board index ' +
            GH +
            ': throttled on board "throttled"; pausing the site for 2 min',
        ]),
      );
    });

    it('a bulk edit of a quarter or more reads the board whole again', async () => {
      const edited = Math.ceil(215 / 4);
      const at = '2026-10-15T08:00:00-04:00';
      const edit = (jobs: Json[]) =>
        jobs.map((job, index) =>
          index < edited ? { ...job, updated_at: at } : job,
        );
      list = { jobs: edit(GITLAB_LIST.jobs) };
      content = { jobs: edit(GITLAB_CONTENT.jobs) };
      refresher.clock += DAY;

      await pass(GH);

      const gitlabCalls = http.greenhouse.calls.filter((call) =>
        call.path.startsWith(GITLAB),
      );
      expect(gitlabCalls).toEqual([
        { path: GITLAB, params: {} },
        { path: GITLAB, params: { content: 'true' } },
      ]);
      const [row] = await prisma.$queryRaw<
        Array<{ edited: number; described: number }>
      >`
        SELECT count(*) FILTER (
                 WHERE s.description_source_updated_at = ${new Date(at)}::timestamptz
               )::int AS edited,
               count(*) FILTER (WHERE p.description_complete)::int AS described
        FROM "user_content"."board_listings" l
        JOIN "user_content"."company_boards" b ON b.id = l.board_id
        JOIN "user_content"."job_postings" p ON p.id = l.posting_id
        JOIN "user_content"."board_posting_state" s ON s.posting_id = p.id
        WHERE b.site = ${GH} AND b.slug = 'gitlab'
      `;
      expect(row).toEqual({ edited, described: 215 });
    });

    it('an unchanged board costs one list request and rewrites no row', async () => {
      const rows = () => prisma.$queryRaw<
        Array<{ xmin: string; state_xmin: string; last_seen_at: Date }>
      >`
        SELECT p.xmin::text, s.xmin::text AS state_xmin, p.last_seen_at
        FROM "user_content"."job_postings" p
        JOIN "user_content"."board_posting_state" s ON s.posting_id = p.id
        WHERE p.source = ${GH}
        ORDER BY p.external_id
      `;
      const before = await rows();
      expect(before).toHaveLength(216);
      refresher.clock += DAY;

      await pass(GH);

      expect(
        http.greenhouse.calls.filter((call) => call.path.startsWith(GITLAB)),
      ).toEqual([{ path: GITLAB, params: {} }]);
      expect(await rows()).toEqual(before);
    });
  });

  describe('Lever', () => {
    const PATH = '/v0/postings/spotify';
    const gone = String(SPOTIFY[0].id);
    let postings: Json[] = SPOTIFY;

    beforeAll(async () => {
      await addBoards(LV, ['spotify']);
      http.lever.route = (path) => (path === PATH ? postings : notFound());
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description, url,
           content_hash, created_at, updated_at)
        VALUES (gen_random_uuid()::text, ${LV}, ${gone}, 'Engineer', 'Spotify',
                'A job.', 'https://jobs.example', 'hash',
                now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
      `;
    });

    it('closes a posting after two reads without it', async () => {
      const first = await pass(LV);
      // The posting a live search stored is taken over, not added.
      expect(first).toMatchObject({
        withJobs: 1,
        added: SPOTIFY.length - 1,
        jobs: SPOTIFY.length,
      });

      postings = SPOTIFY.slice(1);
      refresher.clock += DAY;
      expect(await pass(LV)).toMatchObject({ closed: 0 });
      refresher.clock += DAY;
      const third = await pass(LV);

      expect(third).toMatchObject({ closed: 1, jobs: SPOTIFY.length - 1 });
      expect(http.lever.calls).toHaveLength(3);
      const [posting] = await prisma.$queryRaw<
        Array<{ expires_at: Date | null }>
      >`
        SELECT expires_at FROM "user_content"."job_postings"
        WHERE source = ${LV} AND external_id = ${gone}
      `;
      expect(posting.expires_at).not.toBeNull();
    });
  });

  describe('a lost lease', () => {
    const LOST = `${SITE_PREFIX}-ashby` as BoardSite;
    const leaseName = `board-refresh-test-${RUN}`;

    afterEach(async () => {
      await prisma.$executeRaw`
        UPDATE "user_content"."background_leases"
        SET holder = ${lease.holder}, expires_at = now() + interval '1 hour'
        WHERE name = ${leaseName}
      `;
    });

    it('a lease lost between the claim and the write leaves the board unclaimed', async () => {
      await addBoards(LOST, ['lost']);
      const losing: BoardReader = {
        site: LOST,
        usage: { requests: 0, bytes: 0 },
        readBoard: async () => {
          await prisma.$executeRaw`
            UPDATE "user_content"."background_leases"
            SET holder = 'another-run'
            WHERE name = ${leaseName}
          `;
          return { status: 'ok', listedIds: [], jobs: [] };
        },
      };
      refresher.bySite.set(LOST, losing);

      await expect(pass(LOST)).rejects.toBeInstanceOf(BoardLeaseLostError);

      const [board] = await boards(LOST);
      expect(board.unfinished_reads).toBe(0);
    });
  });

  describe('SmartRecruiters', () => {
    const postings = SERVICENOW.content;
    const shared = String(postings[1].id);
    const failing = String(postings[2].id);
    let failingAnswers: unknown[] = [];

    beforeAll(async () => {
      await addBoards(SR, ['ServiceNow', 'servicenow-brand', 'unknown-co']);
      http.smartrecruiters.route = (path, params) => {
        if (path === '/v1/companies/ServiceNow/postings') {
          return {
            offset: Number(params.offset),
            totalFound: 24,
            content: postings,
          };
        }
        if (path === '/v1/companies/servicenow-brand/postings') {
          return {
            totalFound: 2,
            content: [postings[1], { ...postings[3], id: 'brand-own' }],
          };
        }
        if (path === '/v1/companies/unknown-co/postings') {
          return { totalFound: 0, content: [] };
        }
        const detail = /\/postings\/([^/]+)$/.exec(path);
        if (detail) {
          if (detail[1] === failing) {
            return failingAnswers.shift() ?? notFound();
          }
          return {
            ...SR_DETAIL,
            id: detail[1],
            postingUrl: `https://jobs.smartrecruiters.com/ServiceNow/${detail[1]}`,
          };
        }
        return notFound();
      };
    });

    it('lists every posting, leaves a shared one to its first board, and parks a failed description for the pass', async () => {
      const summary = await pass(SR);

      const details = http.smartrecruiters.calls.filter((call) =>
        /\/postings\/[^/]+$/.test(call.path),
      );
      expect(details).toHaveLength(25);
      expect(
        details.filter((call) => call.path.endsWith(`/${failing}`)),
      ).toHaveLength(1);
      expect(summary).toMatchObject({
        withJobs: 2,
        empty: 1,
        jobs: 25,
        shared: 1,
        descriptions: 24,
        descriptionFailures: 1,
        waiting: 1,
      });
      const rows = await prisma.$queryRaw<
        Array<{
          external_id: string;
          slug: string;
          url: string;
          failed: boolean;
        }>
      >`
        SELECT p.external_id, o.slug, p.url,
               s.description_failed_at IS NOT NULL AS failed
        FROM "user_content"."job_postings" p
        JOIN "user_content"."board_posting_state" s ON s.posting_id = p.id
        CROSS JOIN LATERAL (
          SELECT b.slug FROM "user_content"."board_listings" l
          JOIN "user_content"."company_boards" b ON b.id = l.board_id
          WHERE l.posting_id = p.id
          ORDER BY l.first_listed_at, l.board_id
          LIMIT 1
        ) o
        WHERE p.source = ${SR}
      `;
      expect(rows.find((row) => row.external_id === shared)?.slug).toBe(
        'ServiceNow',
      );
      expect(rows.find((row) => row.external_id === failing)?.failed).toBe(
        true,
      );
      expect(
        rows.find((row) => row.external_id === String(postings[0].id))?.url,
      ).toBe(
        `https://jobs.smartrecruiters.com/ServiceNow/${String(postings[0].id)}`,
      );
    });

    it('tries a failed description again after the next list read', async () => {
      failingAnswers = [
        {
          ...SR_DETAIL,
          postingUrl: `https://jobs.smartrecruiters.com/ServiceNow/${failing}`,
        },
      ];
      refresher.clock += DAY;

      const summary = await pass(SR);

      const details = http.smartrecruiters.calls.filter((call) =>
        /\/postings\/[^/]+$/.test(call.path),
      );
      expect(details.map((call) => call.path)).toEqual([
        `/v1/companies/ServiceNow/postings/${failing}`,
      ]);
      expect(summary).toMatchObject({ descriptions: 1, waiting: 0 });
      expect(summary.warmAt).toBeInstanceOf(Date);
    });
  });
});
