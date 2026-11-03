/**
 * Real-database checks of the posting backfill: it derives only the
 * postings with a derived column not set, keeps the values already set,
 * pages by id and ends, leaves `updated_at` and every derived row alone,
 * and its query is one probe of `job_postings_underived_idx` next to
 * 50,000 derived postings.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/postings --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Everything runs in one transaction that is rolled back, so no row of
 * the database is left changed (the backfill derives every underived
 * posting, not only this file's).
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { matchWordSet } from '../providers/feed-search.util';
import {
  POSTING_BACKFILL_BATCH_SIZE,
  PostingBackfillService,
  underivedPostingsQuery,
} from './posting-backfill.service';

jest.setTimeout(300_000);

const DB_URL = process.env.JOBS_BOARDS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_BOARDS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const SOURCE = `zz-backfill-test-${randomUUID().slice(0, 8)}`;
const UNDERIVED = 1_003;
const DERIVED = 50_000;

/** Thrown at the end of the test's transaction to roll it back. */
class Rollback extends Error {}

/** Every node of an `EXPLAIN (FORMAT JSON)` plan. */
function planNodes(
  node: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const children = (node.Plans as Array<Record<string, unknown>>) ?? [];
  return [node, ...children.flatMap(planNodes)];
}

interface Derived {
  external_id: string;
  seniority: string | null;
  min_years_experience: number | null;
  search_words: string[] | null;
  updated_at: Date;
  xmin: string;
}

describe('posting backfill on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;

  afterAll(async () => {
    // The rolled-back seed moved the table's statistics.
    await prisma.$executeRaw`ANALYZE "user_content"."job_postings"`;
    await prisma.$disconnect();
  });

  it('derives only underived postings, keeps set values, pages by id and ends on the partial index', async () => {
    const outcome = prisma.$transaction(
      async (tx) => {
        const insert = (
          from: number,
          count: number,
          title: Prisma.Sql,
          seniority: Prisma.Sql,
          words: Prisma.Sql,
          years: Prisma.Sql = Prisma.sql`NULL`,
        ) => tx.$executeRaw`
          INSERT INTO "user_content"."job_postings"
            (id, source, external_id, title, company, description,
             content_hash, seniority, min_years_experience, search_words,
             first_seen_at, last_seen_at, created_at, updated_at)
          SELECT gen_random_uuid()::text, ${SOURCE}, 'p-' || n, ${title},
                 'Acme', 'At least 5 years of experience with Go.', 'hash',
                 ${seniority}, ${years}, ${words},
                 now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC',
                 now() AT TIME ZONE 'UTC',
                 timestamp '2026-01-01 00:00:00'
          FROM generate_series(${from}::int, ${from + count - 1}::int) AS n
        `;
        await insert(
          1,
          DERIVED,
          Prisma.sql`'Engineer ' || n`,
          Prisma.sql`'mid'`,
          Prisma.sql`ARRAY['engineer']`,
        );
        await insert(
          DERIVED + 1,
          UNDERIVED,
          Prisma.sql`'Senior Engineer ' || n`,
          Prisma.sql`NULL`,
          Prisma.sql`NULL`,
        );
        // Set seniority, no words; no seniority, set words; provider years.
        await insert(
          DERIVED + UNDERIVED + 1,
          1,
          Prisma.sql`'Junior Developer'`,
          Prisma.sql`'lead'`,
          Prisma.sql`NULL`,
        );
        await insert(
          DERIVED + UNDERIVED + 2,
          1,
          Prisma.sql`'Senior Developer'`,
          Prisma.sql`NULL`,
          Prisma.sql`ARRAY['kept']`,
        );
        await insert(
          DERIVED + UNDERIVED + 3,
          1,
          Prisma.sql`'Data Engineer'`,
          Prisma.sql`NULL`,
          Prisma.sql`NULL`,
          Prisma.sql`7`,
        );
        const rows = () => tx.$queryRaw<Derived[]>`
          SELECT external_id, seniority, min_years_experience, search_words,
                 updated_at, xmin::text
          FROM "user_content"."job_postings" WHERE source = ${SOURCE}
          ORDER BY id
        `;
        const before = new Map(
          (await rows()).map((row) => [row.external_id, row]),
        );
        const [{ underived }] = await tx.$queryRaw<
          Array<{ underived: number }>
        >`
          SELECT count(*)::int AS underived FROM "user_content"."job_postings"
          WHERE seniority IS NULL OR search_words IS NULL
        `;
        expect(underived).toBeGreaterThanOrEqual(UNDERIVED + 3);

        const afterIds: string[] = [];
        const counting = {
          $queryRaw: (query: Prisma.Sql) => {
            afterIds.push(String(query.values[0]));
            return tx.$queryRaw(query);
          },
          $executeRaw: (...args: Parameters<typeof tx.$executeRaw>) =>
            tx.$executeRaw(...args),
        };
        const service = new PostingBackfillService(
          counting as unknown as PrismaService,
          logger,
        );

        expect(await service.backfill()).toBe(underived);

        // Paged by id: each batch starts after the last id of the one before.
        expect(afterIds).toHaveLength(
          Math.floor(underived / POSTING_BACKFILL_BATCH_SIZE) + 1,
        );
        expect([...afterIds].sort()).toEqual(afterIds);
        expect(new Set(afterIds).size).toBe(afterIds.length);

        const after = new Map(
          (await rows()).map((row) => [row.external_id, row]),
        );
        for (let n = 1; n <= DERIVED; n += 997) {
          expect(after.get(`p-${n}`)!.xmin).toBe(before.get(`p-${n}`)!.xmin);
        }
        const fresh = after.get(`p-${DERIVED + 1}`)!;
        expect(fresh).toMatchObject({
          seniority: 'senior',
          min_years_experience: 5,
          search_words: [...matchWordSet(`Senior Engineer ${DERIVED + 1}`)],
          updated_at: new Date('2026-01-01T00:00:00.000Z'),
        });
        expect(after.get(`p-${DERIVED + UNDERIVED + 1}`)).toMatchObject({
          seniority: 'lead',
          min_years_experience: null,
          search_words: [...matchWordSet('Junior Developer')],
        });
        expect(after.get(`p-${DERIVED + UNDERIVED + 2}`)).toMatchObject({
          seniority: 'senior',
          min_years_experience: 5,
          search_words: ['kept'],
        });
        expect(after.get(`p-${DERIVED + UNDERIVED + 3}`)).toMatchObject({
          seniority: 'mid',
          min_years_experience: 7,
        });

        // The check at the next startup: nothing left, one index probe.
        expect(await service.backfill()).toBe(0);
        await tx.$executeRaw`ANALYZE "user_content"."job_postings"`;
        const [plan] = await tx.$queryRaw<
          Array<{ 'QUERY PLAN': Array<{ Plan: Record<string, unknown> }> }>
        >(
          Prisma.sql`EXPLAIN (FORMAT JSON) ${underivedPostingsQuery('', POSTING_BACKFILL_BATCH_SIZE)}`,
        );
        const nodes = planNodes(plan['QUERY PLAN'][0].Plan);
        expect(
          nodes.some(
            (node) => node['Index Name'] === 'job_postings_underived_idx',
          ),
        ).toBe(true);
        expect(
          nodes.some((node) => String(node['Node Type']).includes('Seq Scan')),
        ).toBe(false);
        throw new Rollback();
      },
      { timeout: 300_000, maxWait: 10_000 },
    );

    // An assertion that failed inside is thrown as itself.
    await outcome.then(
      () => {
        throw new Error('the transaction was not rolled back');
      },
      (error: unknown) => {
        if (!(error instanceof Rollback)) {
          throw error;
        }
      },
    );
    const [{ left }] = await prisma.$queryRaw<Array<{ left: number }>>`
      SELECT count(*)::int AS left FROM "user_content"."job_postings"
      WHERE source = ${SOURCE}
    `;
    expect(left).toBe(0);
  });
});
