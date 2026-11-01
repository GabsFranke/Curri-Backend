/**
 * Real-database checks of the board index registry: the seeds and their
 * idempotence, company name precedence, the lease with two holders (the
 * guarded write, takeover after expiry, the run start kept across
 * attempts), the order of due boards, and the link scan with its cursor
 * and one-hour overlap.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/boards --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board, posting and lease it writes has its own random slug,
 * source or name, and is deleted afterwards; the seed checks write under
 * site names of their own inside a transaction that is rolled back, so no
 * other board row is touched or locked; the link scan cursors the scan
 * checks move are put back in a `finally`. No job board is called.
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { PrismaService } from '../../../database/prisma.service';
import {
  BackgroundLeaseService,
  BoardLeaseLostError,
} from './background-lease.service';
import {
  BoardDiscoveryService,
  LINK_SCAN_OVERLAP_MS,
} from './board-discovery.service';
import { BoardRegistryService, type NewBoard } from './board-registry.service';
import { BOARD_SITES, type BoardSite } from './board-sites';
import { BoardWriteQueue } from './board-write-queue';
import type { CommonCrawlClient } from './common-crawl.client';

jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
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
/** Every board slug this file writes starts with it. */
const PREFIX = `zz-boards-test-${RUN}`;
/** The source of every posting this file writes. */
const SOURCE = `boards-test-${RUN}`;
const HOUR = 60 * 60 * 1000;

/** Thrown to roll a checking transaction back. */
class Rollback extends Error {}

/** The prefix of the site names the seed checks write under. */
const SEED_SITE_PREFIX = `zz-seed-test-${RUN}`;

/** A registry that writes each site's rows under a site name of this file. */
class SeedRegistry extends BoardRegistryService {
  protected rowSite(site: BoardSite): string {
    return `${SEED_SITE_PREFIX}-${site}`;
  }
}

/** A lease service on its own row, as one process of the job. */
class TestLease extends BackgroundLeaseService {
  protected readonly leaseName = `board-index-test-${RUN}`;
}

interface BoardRow {
  id: string;
  site: string;
  slug: string;
  slug_key: string;
  status: string;
  origin: string;
  company_name: string | null;
  company_name_source: string | null;
  captures: number | null;
  crawl_id: string | null;
  updated_at: Date;
}

describe('board index registry on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const asService = prisma as unknown as PrismaService;
  const registry = new BoardRegistryService(asService);

  async function board(
    site: BoardSite,
    slugKey: string,
  ): Promise<BoardRow | undefined> {
    const rows = await prisma.$queryRaw<BoardRow[]>`
      SELECT id, site, slug, slug_key, status, origin, company_name,
             company_name_source, captures, crawl_id, updated_at
      FROM "user_content"."company_boards"
      WHERE site = ${site} AND slug_key = ${slugKey}
    `;
    return rows[0];
  }

  function add(site: BoardSite, boards: NewBoard[]): Promise<number> {
    return prisma.$transaction((tx) => registry.addBoards(tx, site, boards));
  }

  afterAll(async () => {
    await prisma.$executeRaw`
      DELETE FROM "user_content"."company_boards"
      WHERE slug_key LIKE ${`${PREFIX}%`} OR slug_key LIKE ${`eu:${PREFIX}%`}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."job_postings" WHERE source = ${SOURCE}
         OR (source IN ('greenhouse', 'lever')
             AND external_id LIKE ${`${PREFIX}%`})
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."background_leases"
      WHERE name = ${`board-index-test-${RUN}`}
    `;
    await prisma.$disconnect();
  });

  describe('seeds', () => {
    it('fill the registry once: a second seed adds and rewrites nothing', async () => {
      const seeds = new SeedRegistry(asService);
      const seedSites = `${SEED_SITE_PREFIX}-%`;
      const outcome = prisma.$transaction(
        async (tx) => {
          const list = await seeds.seedStarterList(tx);
          const crawl = await seeds.seedCrawlFile(tx);
          expect(list).toEqual({ boards: 60, added: 60 });
          expect(crawl).toEqual({ boards: 7519, added: 7475 });

          const counts = await tx.$queryRaw<
            Array<{
              site: string;
              origin: string;
              n: number;
              named: number;
              with_captures: number;
            }>
          >`
            SELECT substr(site, ${SEED_SITE_PREFIX.length + 2}::int) AS site,
                   origin, count(*)::int AS n,
                   count(*) FILTER (WHERE company_name_source = origin
                     OR (origin = 'crawl' AND company_name_source = 'slug'))::int AS named,
                   count(captures)::int AS with_captures
            FROM "user_content"."company_boards"
            WHERE site LIKE ${seedSites}
            GROUP BY site, origin ORDER BY site, origin
          `;
          expect(counts).toEqual([
            {
              site: 'ashby',
              origin: 'crawl',
              n: 2828,
              named: 2828,
              with_captures: 2828,
            },
            {
              site: 'ashby',
              origin: 'list',
              n: 15,
              named: 15,
              with_captures: 14,
            },
            {
              site: 'greenhouse',
              origin: 'crawl',
              n: 4039,
              named: 4039,
              with_captures: 4039,
            },
            {
              site: 'greenhouse',
              origin: 'list',
              n: 15,
              named: 15,
              with_captures: 14,
            },
            {
              site: 'lever',
              origin: 'crawl',
              n: 25,
              named: 25,
              with_captures: 25,
            },
            {
              site: 'lever',
              origin: 'list',
              n: 15,
              named: 15,
              with_captures: 2,
            },
            {
              site: 'smartrecruiters',
              origin: 'crawl',
              n: 583,
              named: 583,
              with_captures: 583,
            },
            {
              site: 'smartrecruiters',
              origin: 'list',
              n: 15,
              named: 15,
              with_captures: 14,
            },
          ]);

          // The starter list keeps its case and name; the crawl adds its
          // captures to a starter board it also lists.
          const [serviceNow] = await tx.$queryRaw<BoardRow[]>`
            SELECT slug, slug_key, status, origin, company_name,
                   company_name_source, captures, crawl_id
            FROM "user_content"."company_boards"
            WHERE site = ${`${SEED_SITE_PREFIX}-smartrecruiters`}
              AND slug_key = 'servicenow'
          `;
          expect(serviceNow).toMatchObject({
            slug: 'ServiceNow',
            slug_key: 'servicenow',
            status: 'pending',
            origin: 'list',
            company_name: 'ServiceNow',
            company_name_source: 'list',
            crawl_id: 'CC-MAIN-2026-39',
          });
          expect(serviceNow.captures).toBeGreaterThan(0);
          const [spaced] = await tx.$queryRaw<BoardRow[]>`
            SELECT company_name, company_name_source, origin
            FROM "user_content"."company_boards"
            WHERE site = ${`${SEED_SITE_PREFIX}-ashby`}
              AND slug_key = 'hippocratic ai'
          `;
          expect(spaced).toEqual({
            company_name: 'Hippocratic',
            company_name_source: 'slug',
            origin: 'crawl',
          });

          // An UPDATE writes a new row version (a new ctid), even one that
          // sets the same values.
          const before = await tx.$queryRaw<Array<{ ctid: string }>>`
            SELECT ctid::text AS ctid FROM "user_content"."company_boards"
            WHERE site LIKE ${seedSites} ORDER BY id
          `;
          expect(await seeds.seedStarterList(tx)).toEqual({
            boards: 60,
            added: 0,
          });
          expect(await seeds.seedCrawlFile(tx)).toEqual({
            boards: 7519,
            added: 0,
          });
          const after = await tx.$queryRaw<Array<{ ctid: string }>>`
            SELECT ctid::text AS ctid FROM "user_content"."company_boards"
            WHERE site LIKE ${seedSites} ORDER BY id
          `;
          expect(after).toEqual(before);
          throw new Rollback();
        },
        { timeout: 120_000 },
      );
      await expect(outcome).rejects.toBeInstanceOf(Rollback);
    });

    it('give raw inserts an id, and created_at and updated_at in UTC whatever the session time zone', async () => {
      const slug = `${PREFIX}-ids`;
      await prisma.$transaction(async (tx) => {
        // created_at and updated_at have no time zone: a database default
        // of CURRENT_TIMESTAMP would store the session's local time.
        await tx.$executeRaw`SET LOCAL TIME ZONE 'America/Argentina/Buenos_Aires'`;
        await registry.addBoards(tx, 'greenhouse', [
          {
            slug,
            origin: 'crawl',
            companyName: 'Ids',
            companyNameSource: 'slug',
          },
        ]);
      });
      const row = await board('greenhouse', slug);
      const [{ created_at }] = await prisma.$queryRaw<
        Array<{ created_at: Date }>
      >`
        SELECT created_at FROM "user_content"."company_boards"
        WHERE site = 'greenhouse' AND slug_key = ${slug}
      `;
      expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(Math.abs(row!.updated_at.getTime() - Date.now())).toBeLessThan(
        60_000,
      );
      expect(Math.abs(created_at.getTime() - Date.now())).toBeLessThan(60_000);
    });
  });

  describe('company names', () => {
    it('take a better source over a worse one, and the starter list over any', async () => {
      const key = `${PREFIX}-names`;
      const named = async (
        companyName: string,
        companyNameSource: NewBoard['companyNameSource'],
        origin: NewBoard['origin'] = 'link',
        slug = key,
      ) => {
        await add('greenhouse', [
          { slug, origin, companyName, companyNameSource },
        ]);
        const row = await board('greenhouse', key);
        return [row?.company_name, row?.company_name_source, row?.origin];
      };

      expect(await named('Zz Boards Test', 'slug', 'crawl')).toEqual([
        'Zz Boards Test',
        'slug',
        'crawl',
      ]);
      // link > slug, and the board keeps its origin.
      expect(await named('Acme From A Link', 'link')).toEqual([
        'Acme From A Link',
        'link',
        'crawl',
      ]);
      // slug < link: kept.
      expect(await named('Zz Again', 'slug', 'crawl')).toEqual([
        'Acme From A Link',
        'link',
        'crawl',
      ]);
      // An equal source does not replace either.
      expect(await named('Another Link Name', 'link')).toEqual([
        'Acme From A Link',
        'link',
        'crawl',
      ]);
      // feed > link.
      expect(await named('Acme Feed Inc', 'feed')).toEqual([
        'Acme Feed Inc',
        'feed',
        'crawl',
      ]);
      expect(await named('Acme Link Again', 'link')).toEqual([
        'Acme Feed Inc',
        'feed',
        'crawl',
      ]);
      // The starter list wins, takes the board's origin and its slug's case.
      expect(
        await named('Acme', 'list', 'list', `${PREFIX}-Names`.toUpperCase()),
      ).toEqual(['Acme', 'list', 'list']);
      expect((await board('greenhouse', key))?.slug).toBe(
        `${PREFIX}-Names`.toUpperCase(),
      );
      // An edited starter list name replaces the old one.
      expect(await named('Acme Corp', 'list', 'list')).toEqual([
        'Acme Corp',
        'list',
        'list',
      ]);
      // Nothing replaces a starter list name.
      expect(await named('Acme Feed Inc', 'feed')).toEqual([
        'Acme Corp',
        'list',
        'list',
      ]);
    });

    it('fill captures and crawl id only when unset, and keep the found case', async () => {
      const slug = `${PREFIX}-Cased`;
      const key = slug.toLowerCase();
      await add('ashby', [
        {
          slug,
          origin: 'link',
          companyName: 'Cased',
          companyNameSource: 'link',
        },
      ]);
      await add('ashby', [
        {
          slug: key,
          origin: 'crawl',
          companyName: 'Zz',
          companyNameSource: 'slug',
          captures: 12,
          crawlId: 'CC-MAIN-2026-39',
        },
      ]);
      await add('ashby', [
        {
          slug: key,
          origin: 'crawl',
          companyName: 'Zz',
          companyNameSource: 'slug',
          captures: 99,
          crawlId: 'CC-MAIN-2026-43',
        },
      ]);
      expect(await board('ashby', key)).toMatchObject({
        slug,
        origin: 'link',
        company_name: 'Cased',
        captures: 12,
        crawl_id: 'CC-MAIN-2026-39',
      });
    });

    it('take a cased slug over a lowercase seed slug, never over a cased one', async () => {
      const key = `${PREFIX}-seedcase`;
      await add('ashby', [
        {
          slug: key,
          origin: 'crawl',
          companyName: 'Seedcase',
          companyNameSource: 'slug',
          captures: 3,
        },
      ]);
      await add('ashby', [
        {
          slug: `${PREFIX}-SeedCase`,
          origin: 'link',
          companyName: 'Seed Case',
          companyNameSource: 'link',
        },
      ]);
      expect(await board('ashby', key)).toMatchObject({
        slug: `${PREFIX}-SeedCase`,
        origin: 'crawl',
        company_name: 'Seed Case',
      });

      // A cased slug stays: another case, or the lowercase seed again,
      // does not replace it.
      await add('ashby', [
        {
          slug: `${PREFIX}-SEEDCASE`,
          origin: 'link',
          companyName: 'Seed Case',
          companyNameSource: 'link',
        },
        {
          slug: key,
          origin: 'crawl',
          companyName: 'Seedcase',
          companyNameSource: 'slug',
        },
      ]);
      expect((await board('ashby', key))?.slug).toBe(`${PREFIX}-SeedCase`);
    });

    it('skip slugs that are no boards, and count a slug listed twice once', async () => {
      const added = await add('lever', [
        {
          slug: `${PREFIX}-twice`,
          origin: 'link',
          companyName: 'First',
          companyNameSource: 'link',
        },
        {
          slug: `${PREFIX}-TWICE`,
          origin: 'link',
          companyName: 'Second',
          companyNameSource: 'link',
        },
        {
          slug: `${PREFIX} spaced`,
          origin: 'link',
          companyName: 'Spaced',
          companyNameSource: 'link',
        },
      ]);
      expect(added).toBe(1);
      expect(await board('lever', `${PREFIX}-twice`)).toMatchObject({
        slug: `${PREFIX}-twice`,
        company_name: 'First',
      });
      expect(await board('lever', `${PREFIX} spaced`)).toBeUndefined();
    });
  });

  describe('due boards', () => {
    it('come pending first (list, link, crawl by captures), then by oldest due time', async () => {
      const slug = (name: string) => `${PREFIX}-due-${name}`;
      const boards: NewBoard[] = [
        {
          slug: slug('crawl-small'),
          origin: 'crawl',
          companyName: 'a',
          companyNameSource: 'slug',
          captures: 5,
        },
        {
          slug: slug('crawl-big'),
          origin: 'crawl',
          companyName: 'b',
          companyNameSource: 'slug',
          captures: 50,
        },
        {
          slug: slug('link'),
          origin: 'link',
          companyName: 'c',
          companyNameSource: 'link',
        },
        {
          slug: slug('list'),
          origin: 'list',
          companyName: 'd',
          companyNameSource: 'list',
        },
        {
          slug: slug('active-old'),
          origin: 'list',
          companyName: 'e',
          companyNameSource: 'list',
        },
        {
          slug: slug('active-new'),
          origin: 'crawl',
          companyName: 'f',
          companyNameSource: 'slug',
        },
        {
          slug: slug('not-due'),
          origin: 'list',
          companyName: 'g',
          companyNameSource: 'list',
        },
        {
          slug: slug('retired'),
          origin: 'list',
          companyName: 'h',
          companyNameSource: 'list',
        },
        {
          slug: slug('quarantined'),
          origin: 'list',
          companyName: 'i',
          companyNameSource: 'list',
        },
      ];
      await add('lever', boards);
      const now = new Date();
      const set = (name: string, sql: Prisma.Sql) =>
        prisma.$executeRaw`
          UPDATE "user_content"."company_boards" SET ${sql}
          WHERE site = 'lever' AND slug_key = ${slug(name)}
        `;
      await set(
        'active-old',
        Prisma.sql`status = 'active', next_refresh_at = ${new Date(now.getTime() - 5 * HOUR)}::timestamptz`,
      );
      await set(
        'active-new',
        Prisma.sql`status = 'active', next_refresh_at = ${new Date(now.getTime() - HOUR)}::timestamptz`,
      );
      await set(
        'not-due',
        Prisma.sql`status = 'active', next_refresh_at = ${new Date(now.getTime() + HOUR)}::timestamptz`,
      );
      await set('retired', Prisma.sql`status = 'retired'`);
      await set('quarantined', Prisma.sql`unfinished_reads = 2`);

      const due = (await registry.dueBoards('lever', now))
        .map((row) => row.slug)
        .filter((value) => value.startsWith(slug('')));
      expect(due).toEqual([
        slug('list'),
        slug('link'),
        slug('crawl-big'),
        slug('crawl-small'),
        slug('active-old'),
        slug('active-new'),
      ]);
    });
  });

  describe('lease with two holders', () => {
    const runKey = `run-${RUN}`;
    const first = new TestLease(asService);
    const second = new TestLease(asService);

    async function insertProbe(
      lease: BackgroundLeaseService,
      name: string,
    ): Promise<void> {
      await lease.guardedTransaction((tx) =>
        registry.addBoards(tx, 'ashby', [
          {
            slug: `${PREFIX}-lease-${name}`,
            origin: 'link',
            companyName: name,
            companyNameSource: 'link',
          },
        ]),
      );
    }

    it('lets one holder at a time write, and the other take over only after expiry', async () => {
      const grant = await first.acquire(runKey);
      expect(grant).not.toBeNull();
      expect(grant!.stopAt.getTime() - grant!.runStartedAt.getTime()).toBe(
        22 * HOUR,
      );

      // The second holder can neither take, renew nor use the live lease.
      expect(await second.acquire(runKey)).toBeNull();
      expect(await second.renew()).toBe(0);
      await expect(insertProbe(second, 'second-early')).rejects.toBeInstanceOf(
        BoardLeaseLostError,
      );
      expect(
        await board('ashby', `${PREFIX}-lease-second-early`),
      ).toBeUndefined();

      expect(await first.renew()).toBe(1);
      await insertProbe(first, 'first');
      expect(await board('ashby', `${PREFIX}-lease-first`)).toBeDefined();

      // The first holder stalls past its lease: the second takes over, and
      // the first can no longer write.
      await prisma.$executeRaw`
        UPDATE "user_content"."background_leases"
        SET expires_at = now() - interval '1 second'
        WHERE name = ${`board-index-test-${RUN}`}
      `;
      const takeover = await second.acquire(runKey);
      expect(takeover?.runStartedAt).toEqual(grant!.runStartedAt);
      expect(takeover?.stopAt).toEqual(grant!.stopAt);
      expect(await first.renew()).toBe(0);
      await expect(insertProbe(first, 'first-late')).rejects.toBeInstanceOf(
        BoardLeaseLostError,
      );
      expect(
        await board('ashby', `${PREFIX}-lease-first-late`),
      ).toBeUndefined();
      await insertProbe(second, 'second');
      expect(await board('ashby', `${PREFIX}-lease-second`)).toBeDefined();

      // Releasing is the holder's alone; a release keeps the run's start.
      await first.release();
      expect(await first.acquire(runKey)).toBeNull();
      await second.release();
      const [released] = await prisma.$queryRaw<
        Array<{ run_key: string; run_started_at: Date; live: boolean }>
      >`
        SELECT run_key, run_started_at, expires_at > now() AS live
        FROM "user_content"."background_leases"
        WHERE name = ${`board-index-test-${RUN}`}
      `;
      expect(released).toEqual({
        run_key: runKey,
        run_started_at: grant!.runStartedAt,
        live: false,
      });

      // Another run (a new run key) starts its own clock.
      const nextRun = await first.acquire(`${runKey}-next`);
      expect(nextRun!.runStartedAt.getTime()).toBeGreaterThan(
        grant!.runStartedAt.getTime(),
      );
      await first.release();
    });
  });

  describe('link scan', () => {
    const discoveryLease = new TestLease(asService);
    const discovery = new BoardDiscoveryService(
      asService,
      discoveryLease,
      registry,
      new BoardWriteQueue(discoveryLease),
      // The link scan reads no crawl.
      {} as CommonCrawlClient,
    );

    async function posting(
      source: string,
      url: string,
      company: string,
      updatedAt: Date,
      createdAt: Date = updatedAt,
    ): Promise<void> {
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description, url,
           content_hash, created_at, updated_at)
        VALUES (gen_random_uuid()::text, ${source}, ${`${PREFIX}-${randomUUID()}`},
                'Engineer', ${company}, 'A job.', ${url}, 'hash',
                ${createdAt}::timestamptz AT TIME ZONE 'UTC',
                ${updatedAt}::timestamptz AT TIME ZONE 'UTC')
      `;
    }

    /**
     * Runs `check`, then puts the sites' link scan cursors back as they
     * were, even when it fails: a check moves them far into the future.
     */
    async function keepingCursors(check: () => Promise<void>): Promise<void> {
      const saved = await prisma.$queryRaw<
        Array<{ site: string; link_scan_at: Date | null }>
      >`
        SELECT site, link_scan_at FROM "user_content"."board_index_sites"
        WHERE site = ANY(${[...BOARD_SITES]}::text[])
      `;
      try {
        await check();
      } finally {
        await prisma.$executeRaw`
          DELETE FROM "user_content"."board_index_sites"
          WHERE site = ANY(${[...BOARD_SITES]}::text[])
            AND site <> ALL(${saved.map((row) => row.site)}::text[])
        `;
        for (const row of saved) {
          await prisma.$executeRaw`
            UPDATE "user_content"."board_index_sites"
            SET link_scan_at = ${row.link_scan_at}::timestamptz
            WHERE site = ${row.site}
          `;
        }
      }
    }

    async function setCursor(site: BoardSite, at: Date | null): Promise<void> {
      await prisma.$executeRaw`
        INSERT INTO "user_content"."board_index_sites" (site, link_scan_at, updated_at)
        VALUES (${site}, ${at}::timestamptz, now() AT TIME ZONE 'UTC')
        ON CONFLICT (site) DO UPDATE SET link_scan_at = EXCLUDED.link_scan_at
      `;
    }

    beforeAll(async () => {
      expect(await discoveryLease.acquire(`links-${RUN}`)).not.toBeNull();
    });

    afterAll(async () => {
      await discoveryLease.release();
    });

    it('reads postings updated since the last scan minus one hour, and moves the cursor', () =>
      keepingCursors(async () => {
        // Far in the future, so no other posting of the database is newer.
        const cursor = new Date('2099-01-01T00:00:00.000Z');
        for (const site of [
          'greenhouse',
          'lever',
          'ashby',
          'smartrecruiters',
        ] as const) {
          await setCursor(site, cursor);
        }
        const at = (offsetMs: number) => new Date(cursor.getTime() + offsetMs);

        await posting(
          SOURCE,
          `https://job-boards.greenhouse.io/${PREFIX}-overlap/jobs/1`,
          'Overlap Co',
          at(-LINK_SCAN_OVERLAP_MS / 2),
        );
        await posting(
          SOURCE,
          `https://boards.greenhouse.io/${PREFIX}-too-old/jobs/2`,
          'Too Old Co',
          at(-LINK_SCAN_OVERLAP_MS - HOUR / 2),
        );
        await posting(
          SOURCE,
          `https://jobs.eu.lever.co/${PREFIX}-EuBoard/abc`,
          'Euro Co',
          at(HOUR),
        );
        await posting(
          SOURCE,
          `https://jobs.ashbyhq.com/${PREFIX}%20spaced/123`,
          '',
          at(HOUR),
        );
        await posting(
          SOURCE,
          `https://jobs.smartrecruiters.com/${PREFIX}-Sr/744000155611429`,
          'SR Brand',
          at(HOUR),
        );
        // The site's own postings name boards it already reads.
        await posting(
          'greenhouse',
          `https://job-boards.greenhouse.io/${PREFIX}-own/jobs/3`,
          'Own Co',
          at(HOUR),
        );
        // Nor does any board site's: their postings link to their own site.
        await posting(
          'lever',
          `https://job-boards.greenhouse.io/${PREFIX}-from-lever/jobs/5`,
          'Lever Co',
          at(HOUR),
        );

        const scanAt = at(2 * HOUR);
        const results = await discovery.learnFromPostings(scanAt);

        expect(results).toEqual([
          { site: 'greenhouse', postings: 1, added: 1, revived: 0 },
          { site: 'lever', postings: 1, added: 1, revived: 0 },
          { site: 'ashby', postings: 1, added: 1, revived: 0 },
          { site: 'smartrecruiters', postings: 1, added: 1, revived: 0 },
        ]);
        expect(await board('greenhouse', `${PREFIX}-overlap`)).toMatchObject({
          status: 'pending',
          origin: 'link',
          company_name: 'Overlap Co',
          company_name_source: 'link',
        });
        expect(await board('greenhouse', `${PREFIX}-too-old`)).toBeUndefined();
        expect(await board('greenhouse', `${PREFIX}-own`)).toBeUndefined();
        expect(
          await board('greenhouse', `${PREFIX}-from-lever`),
        ).toBeUndefined();
        expect(await board('lever', `eu:${PREFIX}-euboard`)).toMatchObject({
          slug: `eu:${PREFIX}-EuBoard`,
          company_name: 'Euro Co',
        });
        expect(await board('ashby', `${PREFIX} spaced`)).toMatchObject({
          slug: `${PREFIX} spaced`,
          company_name_source: 'slug',
        });
        expect(await board('smartrecruiters', `${PREFIX}-sr`)).toMatchObject({
          slug: `${PREFIX}-Sr`,
          company_name: 'SR Brand',
        });

        const cursors = await prisma.$queryRaw<
          Array<{ site: string; link_scan_at: Date }>
        >`
          SELECT site, link_scan_at FROM "user_content"."board_index_sites"
          WHERE site = ANY(${[...BOARD_SITES]}::text[]) ORDER BY site
        `;
        expect(cursors.map((row) => row.link_scan_at)).toEqual(
          Array(4).fill(scanAt),
        );

        // The next scan re-reads the last hour only, and adds nothing twice.
        await posting(
          SOURCE,
          `https://job-boards.greenhouse.io/${PREFIX}-late/jobs/4`,
          'Late Co',
          at(2 * HOUR - LINK_SCAN_OVERLAP_MS / 2),
        );
        const again = await discovery.learnFromPostings(at(3 * HOUR));
        expect(again[0]).toEqual({
          site: 'greenhouse',
          postings: 1,
          added: 1,
          revived: 0,
        });
        expect(again.slice(1).map((result) => result.added)).toEqual([0, 0, 0]);
        expect(await board('greenhouse', `${PREFIX}-late`)).toBeDefined();
      }));

    it('names a retired lowercase seed board in the case a new link gives, as it brings it back', () =>
      keepingCursors(async () => {
        const cursor = new Date('2099-03-01T00:00:00.000Z');
        await setCursor('ashby', cursor);
        const key = `${PREFIX}-linear`;
        await add('ashby', [
          {
            slug: key,
            origin: 'crawl',
            companyName: 'Linear',
            companyNameSource: 'slug',
          },
        ]);
        const lastRead = new Date('2099-02-15T00:00:00.000Z');
        await prisma.$executeRaw`
          UPDATE "user_content"."company_boards"
          SET status = 'retired', consecutive_missing = 3,
              last_read_at = ${lastRead}::timestamptz
          WHERE site = 'ashby' AND slug_key = ${key}
        `;
        await posting(
          SOURCE,
          `https://jobs.ashbyhq.com/${PREFIX}-Linear/abc`,
          'Linear',
          new Date(cursor.getTime() + HOUR),
          new Date(lastRead.getTime() + HOUR),
        );

        const results = await discovery.learnFromPostings(
          new Date(cursor.getTime() + 2 * HOUR),
        );

        expect(results.find((result) => result.site === 'ashby')).toMatchObject(
          {
            added: 0,
            revived: 1,
          },
        );
        expect(await board('ashby', key)).toMatchObject({
          slug: `${PREFIX}-Linear`,
          status: 'pending',
        });
      }));

    it('brings back a retired board only for a posting stored after its last read', () =>
      keepingCursors(async () => {
        const cursor = new Date('2099-02-01T00:00:00.000Z');
        await setCursor('greenhouse', cursor);
        const lastRead = new Date('2099-01-15T00:00:00.000Z');
        for (const name of ['revived', 'still-retired']) {
          await add('greenhouse', [
            {
              slug: `${PREFIX}-${name}`,
              origin: 'crawl',
              companyName: name,
              companyNameSource: 'slug',
            },
          ]);
          await prisma.$executeRaw`
            UPDATE "user_content"."company_boards"
            SET status = 'retired', consecutive_missing = 3,
                last_read_at = ${lastRead}::timestamptz
            WHERE site = 'greenhouse' AND slug_key = ${`${PREFIX}-${name}`}
          `;
        }
        const updatedAt = new Date(cursor.getTime() + HOUR);
        await posting(
          SOURCE,
          `https://job-boards.greenhouse.io/${PREFIX}-revived/jobs/5`,
          'Revived Co',
          updatedAt,
          new Date(lastRead.getTime() + HOUR),
        );
        await posting(
          SOURCE,
          `https://job-boards.greenhouse.io/${PREFIX}-still-retired/jobs/6`,
          'Old Link Co',
          updatedAt,
          new Date(lastRead.getTime() - HOUR),
        );

        const [greenhouse] = await discovery.learnFromPostings(
          new Date(cursor.getTime() + 2 * HOUR),
        );

        expect(greenhouse).toEqual({
          site: 'greenhouse',
          postings: 2,
          added: 0,
          revived: 1,
        });
        expect(await board('greenhouse', `${PREFIX}-revived`)).toMatchObject({
          status: 'pending',
          company_name: 'Revived Co',
        });
        const stillRetired = await prisma.$queryRaw<
          Array<{ status: string; consecutive_missing: number }>
        >`
          SELECT status, consecutive_missing FROM "user_content"."company_boards"
          WHERE site = 'greenhouse' AND slug_key = ${`${PREFIX}-still-retired`}
        `;
        expect(stillRetired).toEqual([
          { status: 'retired', consecutive_missing: 3 },
        ]);
      }));
  });
});
