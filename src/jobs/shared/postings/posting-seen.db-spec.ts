/**
 * Real-database checks of the seen rule (`posting-seen.ts`): its Prisma,
 * SQL and in-code forms agree on 13 postings at three cutoffs (a 404 read
 * moves a board's last read, a failed read does not); the daily cleanup
 * never deletes a posting a board lists, however long ago its board was
 * read; and on 300,000 postings and listings the feed's `hideStale` and
 * the SQL form reach `board_listings` only by a probe of
 * `board_listings_posting_id_idx` per row.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/postings --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board, posting, listing and user it writes uses its own random
 * site, source and user names, and is deleted afterwards. No job board is
 * called.
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { buildFeedQuery } from '../../dashboard/feed/feed-query.builder';
import { BoardPostingsStore } from '../boards/board-postings.store';
import type { BoardSite } from '../boards/board-sites';
import type { ExchangeRatesService } from '../currency/exchange-rates.service';
import { usdConverter } from '../currency/usd-converter';
import { JobPostingsService } from './job-postings.service';
import {
  boardSeenAt,
  postingSeenAt,
  seenSinceSql,
  seenSinceWhere,
  unseenSince,
} from './posting-seen';

jest.setTimeout(600_000);

const DB_URL = process.env.JOBS_BOARDS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARDS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
/** The site of this file's boards and the source of its postings. */
const SITE = `zz-seen-test-${RUN}` as BoardSite;
const BULK = `zz-seen-test-${RUN}-bulk` as BoardSite;
const USER = `auth0|seen-test-${RUN}`;
const DAY = 24 * 60 * 60 * 1000;

/** Every node of an `EXPLAIN (FORMAT JSON)` plan, subplans included. */
function planNodes(
  node: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const children = (node.Plans as Array<Record<string, unknown>>) ?? [];
  return [node, ...children.flatMap(planNodes)];
}

/** A logged Prisma query with its parameters written in as literals. */
function inlined(query: string, params: string): string {
  const values = JSON.parse(params) as Array<string | number | boolean | null>;
  return query.replace(/\$(\d+)/g, (_match, n: string) => {
    const value = values[Number(n) - 1];
    if (value === null) {
      return 'NULL';
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return `'${value.replace(/'/g, "''")}'`;
  });
}

describe('the seen rule on a real database (5899)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const asService = prisma as unknown as PrismaService;
  const store = new BoardPostingsStore(asService);
  const now = new Date();
  const daysAgo = (days: number): Date => new Date(now.getTime() - days * DAY);

  async function board(slug: string, readDaysAgo: number | null) {
    const row = await prisma.companyBoard.create({
      data: {
        site: SITE,
        slug,
        slug_key: slug,
        origin: 'list',
        status: 'active',
        last_read_at: readDaysAgo === null ? null : daysAgo(readDaysAgo),
      },
    });
    return row.id;
  }

  async function posting(
    name: string,
    lastSeenAt: Date,
    boardIds: string[] = [],
  ): Promise<string> {
    const row = await prisma.jobPosting.create({
      data: {
        source: SITE,
        external_id: name,
        title: 'Engineer',
        company: 'Seen Co',
        description: 'The text.',
        content_hash: 'hash',
        last_seen_at: lastSeenAt,
      },
    });
    for (const boardId of boardIds) {
      await prisma.boardListing.create({
        data: { board_id: boardId, posting_id: row.id },
      });
    }
    return row.id;
  }

  beforeAll(async () => {
    const [{ db }] = await prisma.$queryRaw<
      Array<{ db: string }>
    >`SELECT current_database() AS db`;
    if (db !== 'curri_jobs_test') {
      throw new Error(`Refusing to run against ${db}`);
    }
    await prisma.appUser.create({
      data: { auth0_user_id: USER, email: `${RUN}@seen.test` },
    });
  });

  afterAll(async () => {
    // Cascades to its job states.
    await prisma.appUser.deleteMany({ where: { auth0_user_id: USER } });
    // Cascades to their listings.
    await prisma.jobPosting.deleteMany({
      where: { source: { in: [SITE, BULK] } },
    });
    await prisma.companyBoard.deleteMany({
      where: { site: { in: [SITE, BULK] } },
    });
    await prisma.$disconnect();
  });

  it('the Prisma, SQL and in-code forms agree on 13 postings at three cutoffs', async () => {
    const b1 = await board('read-1', 1);
    const b13 = await board('read-13', 13);
    const b15 = await board('read-15', 15);
    const b20 = await board('read-20', 20);
    const never = await board('never-read', null);
    const notFound = await board('not-found', 20);
    const failing = await board('failing', 20);
    const gone = await board('gone', 1);
    const old = daysAgo(30);

    const ids: Record<string, string> = {
      search1: await posting('search1', daysAgo(1)),
      search13: await posting('search13', daysAgo(13)),
      // 6 hours inside the 14-day cutoff: read in a far time zone without
      // the UTC conversion, it would fall 8 hours outside it.
      search14Less6h: await posting(
        'search14Less6h',
        new Date(daysAgo(14).getTime() + 6 * 60 * 60 * 1000),
      ),
      search15: await posting('search15', daysAgo(15)),
      board1: await posting('board1', old, [b1]),
      board13: await posting('board13', old, [b13]),
      board15: await posting('board15', old, [b15]),
      twoBoards13: await posting('twoBoards13', old, [b20, b13]),
      twoBoards15: await posting('twoBoards15', old, [b20, b15]),
      neverRead13: await posting('neverRead13', daysAgo(13), [never]),
      read404: await posting('read404', old, [notFound]),
      readFailed: await posting('readFailed', old, [failing]),
      listingGone: await posting('listingGone', old, [gone]),
    };
    // A 404 read a day ago is written, so its board vouches one read more;
    // a failed read a day ago is not.
    await prisma.$transaction(async (tx) => {
      await store.writeBoardRead(
        tx,
        SITE,
        notFound,
        { status: 'missing', listedIds: [], jobs: [] },
        daysAgo(1),
        usdConverter(new Map([['USD', 1]])),
      );
      await store.writeBoardFailure(tx, failing, 'HTTP 500', daysAgo(1));
    });
    await prisma.boardListing.deleteMany({ where: { board_id: gone } });

    const nameOf = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
    const names = (rows: Array<{ id: string }>): string[] =>
      rows.map((row) => nameOf.get(row.id) ?? row.id).sort();
    const expected: Array<[number, string[]]> = [
      [12, ['board1', 'read404', 'search1']],
      [
        14,
        [
          'board1',
          'board13',
          'neverRead13',
          'read404',
          'search1',
          'search13',
          'search14Less6h',
          'twoBoards13',
        ],
      ],
      [
        16,
        [
          'board1',
          'board13',
          'board15',
          'neverRead13',
          'read404',
          'search1',
          'search13',
          'search14Less6h',
          'search15',
          'twoBoards13',
          'twoBoards15',
        ],
      ],
    ];
    const stored = await prisma.jobPosting.findMany({
      where: { source: SITE },
      select: { id: true, last_seen_at: true },
    });
    const fromBoards = await boardSeenAt(
      prisma,
      stored.map((row) => row.id),
    );

    for (const [days, seen] of expected) {
      const since = daysAgo(days);
      const viaPrisma = await prisma.jobPosting.findMany({
        where: { AND: [{ source: SITE }, seenSinceWhere(since)] },
        select: { id: true },
      });
      const viaSql = await prisma.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT p.id FROM "user_content"."job_postings" p
                   WHERE p.source = ${SITE} AND ${seenSinceSql('p', since)}`,
      );
      // The SQL form compares in UTC whatever the session's time zone.
      const viaSqlFarZone = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`;
        return tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT p.id FROM "user_content"."job_postings" p
                     WHERE p.source = ${SITE} AND ${seenSinceSql('p', since)}`,
        );
      });
      const inCode = stored.filter(
        (row) =>
          postingSeenAt(row.last_seen_at, fromBoards.get(row.id)).getTime() >=
          since.getTime(),
      );

      expect([days, names(viaPrisma)]).toEqual([days, seen]);
      expect([days, names(viaSql)]).toEqual([days, seen]);
      expect([days, names(viaSqlFarZone)]).toEqual([days, seen]);
      expect([days, names(inCode)]).toEqual([days, seen]);
    }
    expect(unseenSince(now)).toEqual(daysAgo(14));
  });

  it('the cleanup never deletes a posting a board lists, however long ago its board was read', async () => {
    // Every time is before 2001, so no other row of the database can match.
    const cutoff = new Date('2001-01-01T00:00:00Z');
    const longAgo = new Date('2000-06-01T00:00:00Z');
    const [{ others }] = await prisma.$queryRaw<Array<{ others: number }>>`
      SELECT count(*)::int AS others FROM "user_content"."job_postings"
      WHERE last_seen_at < ${cutoff} AND source NOT IN (${SITE}, ${BULK})
    `;
    expect(others).toBe(0);
    const unread = await prisma.companyBoard.create({
      data: {
        site: SITE,
        slug: 'unread-for-ages',
        slug_key: 'unread-for-ages',
        origin: 'list',
        status: 'active',
        // 214 days before the cutoff.
        last_read_at: longAgo,
      },
    });
    const listed = await posting('cleanup-listed', longAgo, [unread.id]);
    const held = await posting('cleanup-held', longAgo);
    await prisma.userJobState.create({
      data: { auth0_user_id: USER, posting_id: held },
    });
    const unused = await posting('cleanup-unused', longAgo);
    const seenSince = await posting(
      'cleanup-seen',
      new Date('2001-02-01T00:00:00Z'),
    );
    const postings = new JobPostingsService(
      asService,
      { debug: jest.fn(), warn: jest.fn() } as unknown as LoggerService,
      {} as ExchangeRatesService,
    );

    await expect(postings.deleteUnusedSeenBefore(cutoff)).resolves.toBe(1);

    const left = await prisma.jobPosting.findMany({
      where: { id: { in: [listed, held, unused, seenSince] } },
      select: { id: true },
    });
    expect(left.map((row) => row.id).sort()).toEqual(
      [listed, held, seenSince].sort(),
    );
  });

  describe('the plan on 300,000 postings and listings (row counts, not times)', () => {
    it("reaches board_listings only by a probe of its posting index per row, for the feed's hideStale and the SQL form", async () => {
      // 1,000 boards read 0 to 19 days ago; 300,000 postings, 90% last
      // returned by a search 30 days ago; one listing each, a second for
      // 10%; a user holding 2,000 of the old ones.
      await prisma.$executeRaw`
        INSERT INTO "user_content"."company_boards"
          (id, site, slug, slug_key, status, origin, last_read_at, updated_at)
        SELECT gen_random_uuid()::text, ${BULK}, 'b' || n, 'b' || n, 'active',
               'list', now() - make_interval(days => n % 20),
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 1000) AS n
      `;
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description, url,
           posted_at, seniority, content_hash, search_words, last_seen_at,
           updated_at)
        SELECT gen_random_uuid()::text, ${BULK}, 'bulk-' || n, 'Engineer',
               'Bulk', 'The text.', 'https://jobs.example/' || n,
               now() AT TIME ZONE 'UTC' - make_interval(days => n % 29), 'mid',
               'hash', ARRAY['engineer'],
               now() AT TIME ZONE 'UTC'
                 - make_interval(days => CASE WHEN n % 10 = 0 THEN 1 ELSE 30 END),
               now() AT TIME ZONE 'UTC'
        FROM generate_series(1, 300000) AS n
      `;
      try {
        // So the listings below find their board by its key.
        await prisma.$executeRaw`ANALYZE "user_content"."company_boards"`;
        await prisma.$executeRaw`
          INSERT INTO "user_content"."board_listings" (board_id, posting_id)
          SELECT b.id, p.id
          FROM "user_content"."job_postings" p
          JOIN "user_content"."company_boards" b
            ON b.site = ${BULK}
           AND b.slug_key = 'b' || (1 + substring(p.external_id FROM 6)::int % 1000)
          WHERE p.source = ${BULK}
          UNION ALL
          SELECT b.id, p.id
          FROM "user_content"."job_postings" p
          JOIN "user_content"."company_boards" b
            ON b.site = ${BULK}
           AND b.slug_key = 'b' || (1 + (substring(p.external_id FROM 6)::int + 500) % 1000)
          WHERE p.source = ${BULK}
            AND substring(p.external_id FROM 6)::int % 10 = 3
        `;
        const held = await prisma.$executeRaw`
          INSERT INTO "user_content"."user_job_states"
            (id, auth0_user_id, posting_id, updated_at)
          SELECT gen_random_uuid()::text, ${USER}, p.id, now() AT TIME ZONE 'UTC'
          FROM "user_content"."job_postings" p
          WHERE p.source = ${BULK}
            AND substring(p.external_id FROM 6)::int % 150 = 7
        `;
        expect(held).toBe(2_000);
        for (const table of [
          'job_postings',
          'board_listings',
          'company_boards',
          'user_job_states',
        ]) {
          await prisma.$executeRawUnsafe(`ANALYZE "user_content"."${table}"`);
        }

        const explain = async (sql: string) => {
          const [row] = await prisma.$queryRawUnsafe<
            Array<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown> }> }>
          >(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`);
          return planNodes(row['QUERY PLAN'][0].Plan);
        };
        /**
         * The board_listings nodes: every one a probe of its posting index
         * that reads the listings of one posting (at most 2 here), never
         * the table or the index as a whole.
         */
        const listingProbes = (nodes: Array<Record<string, unknown>>) => {
          const listing = nodes.filter(
            (node) => node['Relation Name'] === 'board_listings',
          );
          expect(listing.length).toBeGreaterThan(0);
          for (const node of listing) {
            expect([node['Node Type'], node['Index Name']]).toEqual([
              expect.stringMatching(/^Index (Only )?Scan$/),
              'board_listings_posting_id_idx',
            ]);
            expect(Number(node['Actual Rows'])).toBeLessThanOrEqual(2);
          }
          return listing.reduce<{ loops: number; rows: number }>(
            (sum, node) => ({
              loops: sum.loops + Number(node['Actual Loops'] ?? 0),
              rows:
                sum.rows +
                Number(node['Actual Rows'] ?? 0) *
                  Number(node['Actual Loops'] ?? 0),
            }),
            { loops: 0, rows: 0 },
          );
        };

        // The feed's page and count queries with hideStale, as Prisma
        // sends them.
        const logging = new PrismaClient({
          datasources: { db: { url: DB_URL } },
          log: [{ emit: 'event', level: 'query' }],
        });
        const sent: Array<{ query: string; params: string }> = [];
        logging.$on('query', (event) => {
          sent.push({ query: event.query, params: event.params });
        });
        const feed = buildFeedQuery({ hideStale: true }, { userId: USER, now });
        try {
          const page = await logging.userJobState.findMany({
            where: feed.where,
            orderBy: feed.orderBy,
            skip: feed.skip,
            take: feed.take,
            include: { posting: true },
          });
          const total = await logging.userJobState.count({
            where: feed.where,
          });
          // Half the user's postings are on boards read 8 days ago, half
          // on boards read 18 days ago.
          expect(page).toHaveLength(20);
          expect(total).toBe(1_000);
        } finally {
          await logging.$disconnect();
        }
        const feedQueries = sent.filter((each) =>
          each.query.includes('board_listings'),
        );
        expect(feedQueries).toHaveLength(2);
        for (const { query, params } of feedQueries) {
          // A probe for each of the user's rows a search last saw 30 days
          // ago, stopping at the first listing on a board read since.
          const probes = listingProbes(await explain(inlined(query, params)));
          expect(probes.loops).toBeGreaterThan(1);
          process.stdout.write(
            `hideStale ${query.startsWith('SELECT COUNT') ? 'count' : 'page'}: board_listings probes ${probes.loops}, rows ${probes.rows}\n`,
          );
        }

        // The SQL form over the whole source, newest first, 2,000 kept.
        const since = unseenSince(now);
        const sqlForm = Prisma.sql`
          SELECT p.id FROM "user_content"."job_postings" p
          WHERE p.source = ${BULK} AND p.description_complete
            AND ${seenSinceSql('p', since)}
          ORDER BY p.posted_at DESC NULLS LAST, p.id
          LIMIT 2000
        `;
        const nodes = await explain(
          inlined(
            sqlForm.text,
            JSON.stringify(
              sqlForm.values.map((value) =>
                value instanceof Date ? value.toISOString() : value,
              ),
            ),
          ),
        );
        const probes = listingProbes(nodes);
        const walked = nodes
          .filter((node) => node['Relation Name'] === 'job_postings')
          .reduce(
            (sum, node) =>
              sum +
              (Number(node['Actual Rows'] ?? 0) +
                Number(node['Rows Removed by Filter'] ?? 0)) *
                Number(node['Actual Loops'] ?? 1),
            0,
          );
        expect(probes.loops).toBeGreaterThan(0);
        expect(probes.loops).toBeLessThanOrEqual(walked);
        expect(walked).toBeLessThan(10_000);
        process.stdout.write(
          `seenSinceSql: job_postings rows walked ${walked}, board_listings probes ${probes.loops}, rows ${probes.rows}\n`,
        );
      } finally {
        await prisma.userJobState.deleteMany({
          where: { auth0_user_id: USER, posting: { source: BULK } },
        });
        await prisma.$executeRaw`
          DELETE FROM "user_content"."job_postings" WHERE source = ${BULK}
        `;
        await prisma.$executeRaw`
          DELETE FROM "user_content"."company_boards" WHERE site = ${BULK}
        `;
        for (const table of [
          'job_postings',
          'board_listings',
          'company_boards',
          'user_job_states',
        ]) {
          await prisma.$executeRawUnsafe(`ANALYZE "user_content"."${table}"`);
        }
      }
    });
  });
});
