/**
 * Real-database checks of the seen rule (`posting-seen.ts`): its Prisma
 * and in-code forms agree on 13 postings at three cutoffs (a 404 read
 * moves a board's last read, a failed read does not); and the daily
 * cleanup never deletes a posting a board lists, however long ago its
 * board was read.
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
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { BoardPostingsStore } from '../boards/board-postings.store';
import type { BoardSite } from '../boards/board-sites';
import type { ExchangeRatesService } from '../currency/exchange-rates.service';
import { usdConverter } from '../currency/usd-converter';
import { JobPostingsService } from './job-postings.service';
import { boardSeenAt, postingSeenAt, seenSinceWhere } from './posting-seen';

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
const USER = `auth0|seen-test-${RUN}`;
const DAY = 24 * 60 * 60 * 1000;

describe('the seen rule on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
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
      where: { source: SITE },
    });
    await prisma.companyBoard.deleteMany({
      where: { site: SITE },
    });
    await prisma.$disconnect();
  });

  it('the Prisma and in-code forms agree on 13 postings at three cutoffs', async () => {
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
      // 6 hours inside the 14-day cutoff.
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
      const inCode = stored.filter(
        (row) =>
          postingSeenAt(row.last_seen_at, fromBoards.get(row.id)).getTime() >=
          since.getTime(),
      );

      expect([days, names(viaPrisma)]).toEqual([days, seen]);
      expect([days, names(inCode)]).toEqual([days, seen]);
    }
  });

  it('the cleanup never deletes a posting a board lists, however long ago its board was read', async () => {
    // Every time is before 2001, so no other row of the database can match.
    const cutoff = new Date('2001-01-01T00:00:00Z');
    const longAgo = new Date('2000-06-01T00:00:00Z');
    const [{ others }] = await prisma.$queryRaw<Array<{ others: number }>>`
      SELECT count(*)::int AS others FROM "user_content"."job_postings"
      WHERE last_seen_at < ${cutoff} AND source <> ${SITE}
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
});
