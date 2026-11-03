/**
 * Real-database checks of the board index's storage on the catalog: a
 * board write inserts postings with their state and listing (raw inserts
 * supplying `id` and the timestamps), writes nothing for an unchanged read
 * (not even `last_seen_at`), rewrites a changed posting with its derived
 * columns and one a search wrote since, keeps one posting for a job two
 * boards list (written by its owner, closed only when both have missed it
 * twice), closes and reopens postings with the same id, keeps a closed
 * posting a user holds, parks failed descriptions until the next list
 * read, orders the description backlog, latches a site warm, closes the
 * postings no board lists, and rolls a guarded write back once the lease
 * is lost.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/boards --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board, posting, listing, state and site row it writes uses its own
 * random site names, and is deleted afterwards; so is its one user. No job
 * board is called.
 */
import { randomUUID } from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { JobListing } from '../../types/job.types';
import type { ExchangeRatesService } from '../currency/exchange-rates.service';
import { usdConverter } from '../currency/usd-converter';
import { jobContentHash } from '../postings/content-hash.util';
import { JobPostingsService } from '../postings/job-postings.service';
import { matchWordSet } from '../providers/feed-search.util';
import {
  BackgroundLeaseService,
  BoardLeaseLostError,
} from './background-lease.service';
import { BoardPostingsStore } from './board-postings.store';
import { BoardRegistryService } from './board-registry.service';
import type { BoardSite } from './board-sites';
import { BoardWriteQueue } from './board-write-queue';
import type { BoardJobInput, BoardRead } from './readers/board-reader';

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
/** Every site name this file writes starts with it. */
const SITE_PREFIX = `zz-jobs-test-${RUN}`;
const USER = `auth0|board-postings-test-${RUN}`;
const DAY = 24 * 60 * 60 * 1000;
const TO_USD = usdConverter(
  new Map([
    ['USD', 1],
    ['EUR', 1.17],
  ]),
);
let siteCount = 0;

/** A site of its own for one test. */
function newSite(): BoardSite {
  siteCount += 1;
  return `${SITE_PREFIX}-${siteCount}` as BoardSite;
}

/** A lease service on its own row, as one process of the job. */
class TestLease extends BackgroundLeaseService {
  protected readonly leaseName = `board-jobs-test-${RUN}`;
}

interface JobSpec {
  id: string;
  title?: string;
  description?: string | null;
  isRemote?: boolean;
  postedAt?: Date | null;
  sourceUpdatedAt?: Date | null;
  url?: string;
  company?: string;
  salaryMin?: number;
  salaryCurrency?: string;
  failed?: boolean;
}

function jobInput(spec: JobSpec, site: string): BoardJobInput {
  const listing: JobListing = {
    id: spec.id,
    title: spec.title ?? `Engineer ${spec.id}`,
    company: spec.company ?? '',
    description: '',
    url: spec.url ?? `https://jobs.example/${spec.id}`,
    location: spec.isRemote ? 'Remote' : 'Buenos Aires',
    isRemote: spec.isRemote ?? false,
    remoteScope: spec.isRemote ? 'unknown' : undefined,
    locationRestrictions: spec.isRemote ? [] : undefined,
    country: spec.isRemote ? undefined : 'AR',
    employmentType: 'FULLTIME',
    postedDate:
      spec.postedAt === null
        ? new Date(Number.NaN)
        : (spec.postedAt ?? new Date('2026-10-10T12:00:00Z')),
    source: site,
  };
  if (spec.salaryMin !== undefined) {
    listing.salaryMin = spec.salaryMin;
    listing.salaryCurrency = spec.salaryCurrency ?? 'USD';
  }
  return {
    listing,
    description:
      spec.description === undefined ? 'The text.' : spec.description,
    sourceUpdatedAt: spec.sourceUpdatedAt ?? null,
    officeNames: [],
    descriptionFailed: spec.failed,
  };
}

function listed(
  site: string,
  specs: JobSpec[],
  companyName?: string,
): BoardRead {
  const jobs = specs.map((spec) => jobInput(spec, site));
  return {
    status: 'ok',
    companyName,
    listedIds: jobs.map((job) => job.listing.id),
    jobs,
  };
}

interface PostingRow {
  id: string;
  external_id: string;
  title: string;
  company: string;
  url: string;
  description: string;
  description_complete: boolean;
  seniority: string | null;
  min_years_experience: number | null;
  salary_min_usd: number | null;
  content_hash: string;
  search_words: string[];
  expires_at: Date | null;
  first_seen_at: Date;
  last_seen_at: Date;
  created_at: Date;
  updated_at: Date;
  xmin: string;
  // board_posting_state
  row_hash: string | null;
  written_at: Date | null;
  description_source_updated_at: Date | null;
  description_failures: number | null;
  description_failed_at: Date | null;
  state_xmin: string | null;
}

describe('board index storage on the catalog, on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const asService = prisma as unknown as PrismaService;
  const registry = new BoardRegistryService(asService);
  const store = new BoardPostingsStore(asService);
  const lease = new TestLease(asService);
  const queue = new BoardWriteQueue(lease);

  async function board(site: BoardSite, slug = 'acme'): Promise<string> {
    await prisma.$transaction((tx) =>
      registry.addBoards(tx, site, [
        {
          slug,
          origin: 'list',
          companyName: 'Acme',
          companyNameSource: 'slug',
        },
      ]),
    );
    const [row] = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "user_content"."company_boards"
      WHERE site = ${site} AND slug_key = ${slug.toLowerCase()}
    `;
    return row.id;
  }

  /** The site's postings with their state, by external id. */
  async function postings(site: BoardSite): Promise<PostingRow[]> {
    return prisma.$queryRaw<PostingRow[]>`
      SELECT p.id, p.external_id, p.title, p.company, p.url, p.description,
             p.description_complete, p.seniority, p.min_years_experience,
             p.salary_min_usd, p.content_hash, p.search_words, p.expires_at,
             p.first_seen_at, p.last_seen_at, p.created_at, p.updated_at,
             p.xmin::text,
             s.row_hash, s.written_at, s.description_source_updated_at,
             s.description_failures, s.description_failed_at,
             s.xmin::text AS state_xmin
      FROM "user_content"."job_postings" p
      LEFT JOIN "user_content"."board_posting_state" s
        ON s.posting_id = p.id
      WHERE p.source = ${site}
      ORDER BY p.external_id
    `;
  }

  /** The site's listings: board slug, external id, misses. */
  async function listings(site: BoardSite) {
    return prisma.$queryRaw<
      Array<{
        slug: string;
        external_id: string;
        missed_reads: number;
        xmin: string;
      }>
    >`
      SELECT b.slug, p.external_id, l.missed_reads, l.xmin::text
      FROM "user_content"."board_listings" l
      JOIN "user_content"."company_boards" b ON b.id = l.board_id
      JOIN "user_content"."job_postings" p ON p.id = l.posting_id
      WHERE b.site = ${site}
      ORDER BY p.external_id, b.slug
    `;
  }

  function write(
    site: BoardSite,
    boardId: string,
    read: BoardRead,
    now = new Date(),
  ) {
    return queue.run((tx) =>
      store.writeBoardRead(tx, site, boardId, read, now, TO_USD),
    );
  }

  /** A posting a live search stored, ten days ago. */
  async function livePosting(
    site: string,
    externalId: string,
    company = 'Live Co',
  ): Promise<string> {
    const [row] = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "user_content"."job_postings"
        (id, source, external_id, title, company, description, url,
         content_hash, search_words, seniority, last_seen_at, created_at,
         updated_at)
      VALUES (gen_random_uuid()::text, ${site}, ${externalId}, 'Engineer',
              ${company}, 'A live text.', 'https://jobs.example', 'hash',
              ARRAY['engineer'], 'mid',
              now() AT TIME ZONE 'UTC' - interval '10 days',
              now() AT TIME ZONE 'UTC' - interval '10 days',
              now() AT TIME ZONE 'UTC' - interval '10 days')
      RETURNING id
    `;
    return row.id;
  }

  beforeAll(async () => {
    expect(await lease.acquire(`run-${RUN}`)).not.toBeNull();
    await prisma.appUser.create({
      data: { auth0_user_id: USER, email: `${RUN}@board-postings.test` },
    });
  });

  afterAll(async () => {
    const like = `${SITE_PREFIX}%`;
    // Cascades to its job states.
    await prisma.appUser.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.$executeRaw`
      DELETE FROM "user_content"."company_boards" WHERE site LIKE ${like}
    `;
    // Cascades to their listings and state.
    await prisma.$executeRaw`
      DELETE FROM "user_content"."job_postings" WHERE source LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."board_index_sites" WHERE site LIKE ${like}
    `;
    await prisma.$executeRaw`
      DELETE FROM "user_content"."background_leases"
      WHERE name LIKE ${`board-jobs-test-${RUN}%`}
    `;
    await prisma.$disconnect();
  });

  describe('a board write', () => {
    it('inserts each job as a posting with its state and listing, derived columns, and names the board from its feed', async () => {
      const site = newSite();
      const boardId = await board(site);
      const before = Date.now();

      const result = await write(
        site,
        boardId,
        listed(
          site,
          [
            { id: '1', salaryMin: 90_000, salaryCurrency: 'EUR' },
            {
              id: '2',
              title: 'Senior Front-End Developers',
              description: 'At least 5 years of experience with React.',
            },
            { id: '3', description: null, company: 'Own Brand' },
          ],
          'Acme Inc',
        ),
      );

      expect(result).toEqual({
        status: 'active',
        listed: 3,
        added: 3,
        rewritten: 0,
        closed: 0,
        shared: 0,
      });
      const rows = await postings(site);
      for (const row of rows) {
        expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
        // Timestamps are UTC without a time zone; read as UTC.
        for (const at of [
          row.updated_at,
          row.first_seen_at,
          row.last_seen_at,
          row.created_at,
          row.written_at!,
        ]) {
          expect(Math.abs(at.getTime() - before)).toBeLessThan(60_000);
        }
        expect(row.written_at).toEqual(row.updated_at);
        expect(row.row_hash).toMatch(/^[0-9a-f]{40}$/);
      }
      expect(rows[0]).toMatchObject({
        company: 'Acme Inc',
        description: 'The text.',
        description_complete: true,
        salary_min_usd: 105_300,
        seniority: 'mid',
      });
      expect(rows[1]).toMatchObject({
        seniority: 'senior',
        min_years_experience: 5,
        search_words: [...matchWordSet('Senior Front-End Developers')],
        content_hash: jobContentHash({
          title: 'Senior Front-End Developers',
          company: 'Acme Inc',
          description: 'At least 5 years of experience with React.',
        }),
      });
      expect(rows[2]).toMatchObject({
        company: 'Own Brand',
        description: '',
        description_complete: false,
        description_source_updated_at: null,
      });
      expect(
        (await listings(site)).map((row) => [row.external_id, row.slug]),
      ).toEqual([
        ['1', 'acme'],
        ['2', 'acme'],
        ['3', 'acme'],
      ]);
      const [boardRow] = await prisma.$queryRaw<
        Array<{
          status: string;
          open_jobs: number;
          company_name: string;
          company_name_source: string;
          unfinished_reads: number;
          next_refresh_at: Date;
        }>
      >`
        SELECT status, open_jobs, company_name, company_name_source,
               unfinished_reads, next_refresh_at
        FROM "user_content"."company_boards" WHERE id = ${boardId}
      `;
      expect(boardRow).toMatchObject({
        status: 'active',
        open_jobs: 3,
        company_name: 'Acme Inc',
        company_name_source: 'feed',
        unfinished_reads: 0,
      });
      expect(boardRow.next_refresh_at.getTime()).toBeGreaterThan(
        before + DAY - 5 * 60 * 60 * 1000,
      );
      const stored = await store.storedJobs(boardId);
      expect(stored.get('3')).toEqual({
        postingId: rows[2].id,
        sourceUpdatedAt: null,
        descriptionSourceUpdatedAt: null,
        described: false,
        officeNames: [],
      });
    });

    it('writes its times in UTC whatever the session time zone', async () => {
      const site = newSite();
      const boardId = await board(site);

      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'America/Argentina/Buenos_Aires'`;
        await store.writeBoardRead(
          tx,
          site,
          boardId,
          listed(site, [{ id: '1' }]),
          new Date(),
          TO_USD,
        );
      });

      const [row] = await postings(site);
      for (const at of [row.updated_at, row.first_seen_at, row.last_seen_at]) {
        expect(Math.abs(at.getTime() - Date.now())).toBeLessThan(60_000);
      }
    });

    it('writes nothing for an unchanged read, the same texts sent again included (Ashby), not even last_seen_at', async () => {
      const site = newSite();
      const boardId = await board(site);
      const read = () =>
        listed(site, [
          { id: '1' },
          { id: '2', description: 'The same long text.' },
        ]);
      await write(site, boardId, read());
      const first = await postings(site);
      const firstListings = await listings(site);

      const again = await write(site, boardId, read());

      expect(again).toMatchObject({ added: 0, rewritten: 0, closed: 0 });
      expect(await postings(site)).toEqual(first);
      expect(await listings(site)).toEqual(firstListings);
    });

    it('rewrites a changed posting with new derived columns, keeping its id and its text when the read has none', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [
          {
            id: '1',
            description: 'At least 2 years of experience with Go.',
            salaryMin: 50_000,
          },
          { id: '2' },
        ]),
      );
      const first = await postings(site);

      const result = await write(
        site,
        boardId,
        listed(site, [
          {
            id: '1',
            title: 'Staff Engineer',
            description: null,
            salaryMin: 60_000,
            salaryCurrency: 'EUR',
          },
          { id: '2', description: null },
        ]),
      );

      expect(result).toMatchObject({ added: 0, rewritten: 1 });
      const rows = await postings(site);
      expect(rows[0]).toMatchObject({
        id: first[0].id,
        title: 'Staff Engineer',
        description: 'At least 2 years of experience with Go.',
        description_complete: true,
        seniority: 'lead',
        min_years_experience: 2,
        salary_min_usd: 70_200,
        content_hash: jobContentHash({
          title: 'Staff Engineer',
          company: 'Acme',
          description: 'At least 2 years of experience with Go.',
        }),
        first_seen_at: first[0].first_seen_at,
        created_at: first[0].created_at,
      });
      expect(rows[0].xmin).not.toBe(first[0].xmin);
      expect(rows[0].row_hash).not.toBe(first[0].row_hash);
      expect(rows[1].xmin).toBe(first[1].xmin);
    });

    it('rewrites a posting whose new text differs, and records what it was read for', async () => {
      const site = newSite();
      const boardId = await board(site);
      const edited = new Date('2026-10-12T00:00:00Z');
      await write(
        site,
        boardId,
        listed(site, [{ id: '1', description: null }]),
      );

      const result = await write(
        site,
        boardId,
        listed(site, [
          { id: '1', description: 'New text.', sourceUpdatedAt: edited },
        ]),
      );

      expect(result).toMatchObject({ rewritten: 1 });
      expect((await postings(site))[0]).toMatchObject({
        description: 'New text.',
        description_complete: true,
        description_source_updated_at: edited,
      });
    });

    it('rewrites a posting a search wrote since, from its own read', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }]));
      // A live search's upsert: its own location (outside the content
      // hash), a later updated_at.
      await prisma.$executeRaw`
        UPDATE "user_content"."job_postings"
        SET location = 'Remote (live)',
            updated_at = now() AT TIME ZONE 'UTC' + interval '1 second'
        WHERE source = ${site}
      `;

      const result = await write(site, boardId, listed(site, [{ id: '1' }]));

      expect(result).toMatchObject({ rewritten: 1 });
      const [row] = await prisma.$queryRaw<
        Array<{ location: string; updated_at: Date; written_at: Date }>
      >`
        SELECT p.location, p.updated_at, s.written_at
        FROM "user_content"."job_postings" p
        JOIN "user_content"."board_posting_state" s ON s.posting_id = p.id
        WHERE p.source = ${site}
      `;
      expect(row.location).toBe('Buenos Aires');
      expect(row.written_at).toEqual(row.updated_at);
    });

    it('takes over a posting a live search stored, with the same id', async () => {
      const site = newSite();
      const boardId = await board(site);
      const id = await livePosting(site, '1');

      const result = await write(
        site,
        boardId,
        listed(site, [{ id: '1', description: null }]),
      );

      expect(result).toMatchObject({ added: 0, rewritten: 1 });
      const [row] = await postings(site);
      expect(row).toMatchObject({
        id,
        company: 'Acme',
        description: 'A live text.',
        description_complete: true,
        content_hash: jobContentHash({
          title: 'Engineer 1',
          company: 'Acme',
          description: 'A live text.',
        }),
      });
      expect(row.row_hash).not.toBeNull();
      expect((await listings(site)).map((each) => each.external_id)).toEqual([
        '1',
      ]);
    });

    it('keeps a job page URL a detail gave when the list has none', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [{ id: '1', url: '', description: null }]),
      );
      const [row] = await postings(site);
      await queue.run((tx) =>
        store.writeDescriptions(tx, [
          {
            id: row.id,
            description: 'Detail text.',
            url: 'https://jobs.example/p/1',
          },
        ]),
      );

      await write(
        site,
        boardId,
        listed(site, [
          { id: '1', title: 'Renamed', url: '', description: null },
        ]),
      );

      expect((await postings(site))[0]).toMatchObject({
        title: 'Renamed',
        url: 'https://jobs.example/p/1',
        description: 'Detail text.',
      });
    });
  });

  describe('closing and reopening', () => {
    it('closes a posting after two reads without it; a held one is kept, and so is an unheld one until the prune', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [{ id: '1' }, { id: 'held' }, { id: '2' }]),
      );
      const [held] = (await postings(site)).filter(
        (row) => row.external_id === 'held',
      );
      await prisma.userJobState.create({
        data: { auth0_user_id: USER, posting_id: held.id },
      });

      const once = await write(site, boardId, listed(site, [{ id: '2' }]));
      expect(once.closed).toBe(0);
      expect(
        (await listings(site)).map((row) => [
          row.external_id,
          row.missed_reads,
        ]),
      ).toEqual([
        ['1', 1],
        ['2', 0],
        ['held', 1],
      ]);
      expect((await postings(site)).map((row) => row.expires_at)).toEqual([
        null,
        null,
        null,
      ]);

      const twice = await write(site, boardId, listed(site, [{ id: '2' }]));

      expect(twice.closed).toBe(2);
      expect((await listings(site)).map((row) => row.external_id)).toEqual([
        '2',
      ]);
      const rows = await postings(site);
      expect(rows.map((row) => row.external_id)).toEqual(['1', '2', 'held']);
      for (const row of [rows[0], rows[2]]) {
        expect(Date.now() - row.expires_at!.getTime()).toBeLessThan(60_000);
      }
      expect(rows[1].expires_at).toBeNull();
      expect(
        await prisma.userJobState.count({ where: { posting_id: held.id } }),
      ).toBe(1);
      expect(await store.jobCount(site)).toBe(1);
    });

    it('reopens a closed posting listed again, with the same id, and sees it now', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      await write(site, boardId, listed(site, [{ id: '2' }]));
      await write(site, boardId, listed(site, [{ id: '2' }]));
      const [closed] = await postings(site);
      expect(closed.expires_at).not.toBeNull();
      await prisma.$executeRaw`
        UPDATE "user_content"."job_postings"
        SET last_seen_at = now() AT TIME ZONE 'UTC' - interval '3 days'
        WHERE id = ${closed.id}
      `;

      const back = await write(
        site,
        boardId,
        listed(site, [{ id: '1' }, { id: '2' }]),
      );

      expect(back).toMatchObject({ added: 0, rewritten: 0 });
      const [row] = await postings(site);
      expect(row).toMatchObject({
        id: closed.id,
        expires_at: null,
        updated_at: closed.updated_at,
      });
      expect(Date.now() - row.last_seen_at.getTime()).toBeLessThan(60_000);
      expect((await listings(site)).map((each) => each.external_id)).toEqual([
        '1',
        '2',
      ]);
    });

    it('resets the misses of a job listed again after one', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      await write(site, boardId, listed(site, [{ id: '2' }]));
      const missed = await postings(site);

      const back = await write(
        site,
        boardId,
        listed(site, [{ id: '1' }, { id: '2' }]),
      );

      expect(back).toMatchObject({ rewritten: 0, closed: 0 });
      expect((await listings(site)).map((row) => row.missed_reads)).toEqual([
        0, 0,
      ]);
      expect(await postings(site)).toEqual(missed);
    });

    it('drops the reopen and the listing of a posting deleted between its read and its lock, with no FK error', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      await write(site, boardId, listed(site, [{ id: '2' }]));
      await write(site, boardId, listed(site, [{ id: '2' }]));
      const [closed] = await postings(site);
      expect([closed.external_id, closed.expires_at]).toEqual([
        '1',
        expect.any(Date),
      ]);

      // The batch's transaction, deleting the posting on another
      // connection right after the batch read it: the batch still sees a
      // closed posting to reopen and list, and its lock finds nothing.
      const deletingAfterRead = (
        tx: Prisma.TransactionClient,
      ): Prisma.TransactionClient =>
        new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop !== '$queryRaw') {
              const value: unknown = Reflect.get(target, prop, receiver);
              return typeof value === 'function'
                ? (...args: unknown[]): unknown =>
                    Reflect.apply(value, target, args) as unknown
                : value;
            }
            return async (
              strings: TemplateStringsArray,
              ...values: unknown[]
            ) => {
              const rows: unknown = await target.$queryRaw(strings, ...values);
              if (strings.join('').includes('AS written_since')) {
                await prisma.$executeRaw`
                  DELETE FROM "user_content"."job_postings"
                  WHERE id = ${closed.id}
                `;
              }
              return rows;
            };
          },
        });

      const back = await queue.run((tx) =>
        store.writeBoardRead(
          deletingAfterRead(tx),
          site,
          boardId,
          listed(site, [{ id: '1' }, { id: '2' }]),
          new Date(),
          TO_USD,
        ),
      );

      expect(back).toMatchObject({ added: 0, rewritten: 0 });
      expect((await postings(site)).map((row) => row.external_id)).toEqual([
        '2',
      ]);
      expect((await listings(site)).map((row) => row.external_id)).toEqual([
        '2',
      ]);
      // The next read lists it again, as a new posting.
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      expect((await listings(site)).map((row) => row.external_id)).toEqual([
        '1',
        '2',
      ]);
    });

    it('counts a 404 or an empty read as listing nothing', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }]));

      const missing = await write(site, boardId, {
        status: 'missing',
        listedIds: [],
        jobs: [],
      });
      expect(missing).toMatchObject({ status: 'missing', closed: 0 });

      const empty = await write(site, boardId, listed(site, []));
      expect(empty).toMatchObject({ status: 'empty', closed: 1 });
      expect(await listings(site)).toEqual([]);
    });
  });

  it('keeps one posting for a job two boards list: its owner writes it, and it closes only once both boards missed it twice', async () => {
    const site = newSite();
    const first = await board(site, 'first');
    const second = await board(site, 'second');
    await write(site, first, listed(site, [{ id: 's', title: 'Shared Role' }]));
    const [before] = await postings(site);

    const other = await write(
      site,
      second,
      listed(site, [{ id: 's', title: 'Other Name' }, { id: 'own' }]),
    );

    expect(other).toMatchObject({ added: 1, rewritten: 0, shared: 1 });
    let rows = await postings(site);
    expect(rows.find((row) => row.external_id === 's')).toMatchObject({
      id: before.id,
      title: 'Shared Role',
      xmin: before.xmin,
    });
    expect(
      (await listings(site)).map((row) => [row.external_id, row.slug]),
    ).toEqual([
      ['own', 'second'],
      ['s', 'first'],
      ['s', 'second'],
    ]);

    // The owner misses it twice: the other board still lists it.
    await write(site, first, listed(site, []));
    const ownerGone = await write(site, first, listed(site, []));
    expect(ownerGone.closed).toBe(0);
    rows = await postings(site);
    expect(rows.find((row) => row.external_id === 's')?.expires_at).toBeNull();

    // The other board owns it now and writes its own read.
    const taken = await write(
      site,
      second,
      listed(site, [{ id: 's', title: 'Other Name' }, { id: 'own' }]),
    );
    expect(taken).toMatchObject({ rewritten: 1, shared: 0 });
    rows = await postings(site);
    expect(rows.find((row) => row.external_id === 's')).toMatchObject({
      id: before.id,
      title: 'Other Name',
    });

    await write(site, second, listed(site, [{ id: 'own' }]));
    const closed = await write(site, second, listed(site, [{ id: 'own' }]));
    expect(closed.closed).toBe(1);
    expect(
      (await postings(site)).find((row) => row.external_id === 's')?.expires_at,
    ).not.toBeNull();
  });

  describe('descriptions', () => {
    it('parks a failed description until the next list read', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [
          { id: 'f', description: null, failed: true },
          { id: 'w', description: null },
        ]),
      );
      const cutoff = new Date('2026-09-01T00:00:00Z');

      expect(
        (await store.nextDescriptionBatch(site, cutoff)).map(
          (job) => job.externalId,
        ),
      ).toEqual(['w']);
      const [parked] = await postings(site);
      expect(parked.description_failures).toBe(1);
      expect(parked.description_failed_at).toBeInstanceOf(Date);

      await write(
        site,
        boardId,
        listed(site, [
          { id: 'f', description: null },
          { id: 'w', description: null },
        ]),
      );

      expect((await postings(site))[0].description_failed_at).toBeNull();
      expect(
        (await store.nextDescriptionBatch(site, cutoff))
          .map((job) => job.externalId)
          .sort(),
      ).toEqual(['f', 'w']);
    });

    it('orders the backlog: recent or undated first, remote first, newest first; then older', async () => {
      const site = newSite();
      const boardId = await board(site, 'Acme-Cased');
      const cutoff = new Date('2026-09-15T00:00:00Z');
      await write(
        site,
        boardId,
        listed(site, [
          {
            id: 'old-remote',
            isRemote: true,
            postedAt: new Date('2026-08-01T00:00:00Z'),
            description: null,
          },
          {
            id: 'new-local',
            postedAt: new Date('2026-10-10T00:00:00Z'),
            description: null,
          },
          {
            id: 'new-remote',
            isRemote: true,
            postedAt: new Date('2026-10-01T00:00:00Z'),
            description: null,
          },
          {
            id: 'newer-remote',
            isRemote: true,
            postedAt: new Date('2026-10-05T00:00:00Z'),
            description: null,
          },
          { id: 'undated', postedAt: null, description: null },
          {
            id: 'old-local',
            postedAt: new Date('2026-08-02T00:00:00Z'),
            description: null,
          },
          { id: 'described', postedAt: new Date('2026-10-11T00:00:00Z') },
        ]),
      );

      const batch = await store.nextDescriptionBatch(site, cutoff, 10);

      expect(batch.map((job) => job.externalId)).toEqual([
        'newer-remote',
        'new-remote',
        'new-local',
        'undated',
        'old-remote',
        'old-local',
      ]);
      expect(batch[0].slug).toBe('Acme-Cased');
      const ids = new Map(
        (await postings(site)).map((row) => [row.external_id, row.id]),
      );
      expect(batch[0].id).toBe(ids.get('newer-remote'));
      expect(
        (await store.nextDescriptionBatch(site, cutoff, 2)).map(
          (job) => job.externalId,
        ),
      ).toEqual(['newer-remote', 'new-remote']);
    });

    it('writes fetched texts with their hash and years, and marks failed calls', async () => {
      const site = newSite();
      const boardId = await board(site);
      const edited = new Date('2026-10-12T00:00:00Z');
      await write(
        site,
        boardId,
        listed(site, [
          { id: 'a', description: null, sourceUpdatedAt: edited },
          { id: 'b', description: null },
        ]),
      );
      const [a, b] = await postings(site);

      await queue.run((tx) =>
        store.writeDescriptions(tx, [
          {
            id: a.id,
            description: 'At least 3 years\u0000 of experience with Go.',
            url: 'https://jobs.example/a',
          },
          { id: b.id, failed: true },
        ]),
      );

      const [doneRow, failedRow] = await postings(site);
      expect(doneRow).toMatchObject({
        description: 'At least 3 years of experience with Go.',
        description_complete: true,
        min_years_experience: 3,
        content_hash: jobContentHash({
          title: 'Engineer a',
          company: 'Acme',
          description: 'At least 3 years of experience with Go.',
        }),
        url: 'https://jobs.example/a',
        description_source_updated_at: edited,
      });
      expect(doneRow.written_at).toEqual(doneRow.updated_at);
      expect(failedRow).toMatchObject({
        description: '',
        description_complete: false,
        description_failures: 1,
      });
      expect(failedRow.description_failed_at).toBeInstanceOf(Date);
      expect(
        await store.undescribed(site, new Date('2026-09-01T00:00:00Z')),
      ).toEqual({ waiting: 1, recent: 1 });

      // The next unchanged read of the board writes no posting.
      const again = await write(
        site,
        boardId,
        listed(site, [
          { id: 'a', description: null, sourceUpdatedAt: edited },
          { id: 'b', description: null },
        ]),
      );
      expect(again).toMatchObject({ added: 0, rewritten: 0 });
      expect((await postings(site))[0].xmin).toBe(doneRow.xmin);
    });
  });

  describe('a lone surrogate (half an emoji) in a text', () => {
    it('is written as U+FFFD by a board write and by a description write', async () => {
      const site = newSite();
      const boardId = await board(site);
      const half = '\ud83d';
      const read = listed(site, [
        {
          id: '1',
          title: `Engineer ${half} Lead`,
          company: `Acme ${half}`,
          description: `Text ${half} end \u{1F600}`,
        },
        { id: '2', description: null },
      ]);
      read.jobs[0].listing.employmentType = `FULL${half}TIME`;
      read.jobs[0].officeNames = [`Office ${half}`];

      await write(site, boardId, read);
      const [, second] = await postings(site);
      await queue.run((tx) =>
        store.writeDescriptions(tx, [
          {
            id: second.id,
            description: `Detail ${half}`,
            url: `https://jobs.example/${half}`,
          },
        ]),
      );

      const rows = await prisma.$queryRaw<
        Array<{
          title: string;
          company: string;
          description: string;
          url: string;
          employment_type: string | null;
          office_names: string[];
        }>
      >`
        SELECT p.title, p.company, p.description, p.url, p.employment_type,
               s.office_names
        FROM "user_content"."job_postings" p
        JOIN "user_content"."board_posting_state" s ON s.posting_id = p.id
        WHERE p.source = ${site}
        ORDER BY p.external_id
      `;
      expect(rows[0]).toMatchObject({
        title: 'Engineer � Lead',
        company: 'Acme �',
        description: 'Text � end \u{1F600}',
        employment_type: 'FULL�TIME',
        office_names: ['Office �'],
      });
      expect(rows[1]).toMatchObject({
        description: 'Detail �',
        url: 'https://jobs.example/�',
      });
    });

    it('is written as U+FFFD in a board name from the feed', async () => {
      const site = newSite();
      const boardId = await board(site);

      await write(site, boardId, listed(site, [{ id: '1' }], 'Acme \ud83d'));

      const [row] = await prisma.$queryRaw<
        Array<{ company_name: string; company_name_source: string }>
      >`
        SELECT company_name, company_name_source
        FROM "user_content"."company_boards" WHERE id = ${boardId}
      `;
      expect(row).toEqual({
        company_name: 'Acme �',
        company_name_source: 'feed',
      });
      expect((await postings(site))[0].company).toBe('Acme �');
    });

    it('in a job id, still matches the stored posting: listed, parked, never closed', async () => {
      const site = newSite();
      const boardId = await board(site);
      const id = 'job-\ud83d';

      for (let read = 0; read < 3; read += 1) {
        await write(
          site,
          boardId,
          listed(site, [{ id, failed: true, description: null }]),
        );
      }

      const [row] = await postings(site);
      expect(row).toMatchObject({
        external_id: 'job-�',
        expires_at: null,
        description_failures: 3,
      });
      expect((await listings(site))[0].missed_reads).toBe(0);
    });

    it('is written as U+FFFD in a failure message', async () => {
      const site = newSite();
      const boardId = await board(site);

      await queue.run((tx) =>
        store.writeBoardFailure(
          tx,
          boardId,
          'HTTP 500: Bad \ud83d',
          new Date(),
        ),
      );

      const [row] = await prisma.$queryRaw<Array<{ last_error: string }>>`
        SELECT last_error FROM "user_content"."company_boards"
        WHERE id = ${boardId}
      `;
      expect(row.last_error).toBe('HTTP 500: Bad �');
    });
  });

  describe('warm latch', () => {
    const cutoff = new Date('2026-09-15T00:00:00Z');

    it('ignores an always-failing pending board and a 404-parked job', async () => {
      const site = newSite();
      const boardId = await board(site);
      const failing = await board(site, 'failing');
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards"
        SET consecutive_failures = 2 WHERE id = ${failing}
      `;
      await write(
        site,
        boardId,
        listed(site, [
          { id: 'gone', description: null, failed: true },
          { id: 'ok' },
        ]),
      );

      const warm = await queue
        .run((tx) => store.finishSite(tx, site, cutoff))
        .then((w) => w.warmAt);

      expect(warm).toEqual(expect.any(Date));
    });

    it('ignores a quarantined pending board, and a closed posting without its text', async () => {
      const site = newSite();
      const stuck = await board(site, 'stuck');
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards"
        SET unfinished_reads = 2 WHERE id = ${stuck}
      `;
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [{ id: '1', description: null }]),
      );
      await write(site, boardId, listed(site, []));
      await write(site, boardId, listed(site, []));

      expect(
        await queue
          .run((tx) => store.finishSite(tx, site, cutoff))
          .then((w) => w.warmAt),
      ).toEqual(expect.any(Date));
    });

    it('waits for pending starter boards and recent postings without a text, then never clears', async () => {
      const site = newSite();
      const boardId = await board(site);

      expect(
        await queue
          .run((tx) => store.finishSite(tx, site, cutoff))
          .then((w) => w.warmAt),
      ).toBeNull();

      await write(
        site,
        boardId,
        listed(site, [
          {
            id: 'old',
            description: null,
            postedAt: new Date('2026-08-01T00:00:00Z'),
          },
          { id: 'recent', description: null },
        ]),
      );
      expect(
        await queue
          .run((tx) => store.finishSite(tx, site, cutoff))
          .then((w) => w.warmAt),
      ).toBeNull();

      const [, recent] = await postings(site);
      await queue.run((tx) =>
        store.writeDescriptions(tx, [{ id: recent.id, description: 'Text.' }]),
      );
      const warm = await queue.run((tx) => store.finishSite(tx, site, cutoff));
      expect(warm.warmAt).toBeInstanceOf(Date);
      expect(warm.warmedNow).toBe(true);

      await write(
        site,
        boardId,
        listed(site, [{ id: 'later', description: null }]),
      );
      expect(
        await queue.run((tx) => store.finishSite(tx, site, cutoff)),
      ).toEqual({ warmAt: warm.warmAt, warmedNow: false });
    });

    it('turns warm in the middle of a pass without ending it, once, as at its end', async () => {
      const site = newSite();
      const boardId = await board(site);
      const latch = () => queue.run((tx) => store.markWarm(tx, site, cutoff));

      expect(await latch()).toEqual({ warmAt: null, warmedNow: false });

      await write(
        site,
        boardId,
        listed(site, [{ id: 'recent', description: null }]),
      );
      expect(await latch()).toEqual({ warmAt: null, warmedNow: false });

      const [recent] = await postings(site);
      await queue.run((tx) =>
        store.writeDescriptions(tx, [{ id: recent.id, description: 'Text.' }]),
      );
      const warm = await latch();
      expect(warm.warmAt).toBeInstanceOf(Date);
      expect(warm.warmedNow).toBe(true);
      const [row] = await prisma.$queryRaw<Array<{ last_run_at: Date | null }>>`
        SELECT last_run_at FROM "user_content"."board_index_sites"
        WHERE site = ${site}
      `;
      expect(row.last_run_at).toBeNull();

      expect(await latch()).toEqual({ warmAt: warm.warmAt, warmedNow: false });
      expect(
        await queue.run((tx) => store.finishSite(tx, site, cutoff)),
      ).toEqual({ warmAt: warm.warmAt, warmedNow: false });
    });

    it('marks the recent jobs of the backlog', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [
          {
            id: 'old',
            description: null,
            postedAt: new Date('2026-08-01T00:00:00Z'),
          },
          { id: 'undated', postedAt: null, description: null },
          { id: 'new', description: null },
        ]),
      );

      expect(
        (await store.nextDescriptionBatch(site, cutoff)).map((job) => [
          job.externalId,
          job.recent,
        ]),
      ).toEqual([
        ['new', true],
        ['undated', true],
        ['old', false],
      ]);
    });
  });

  it('closes the open postings of a site no board lists, batch by batch, and nothing else', async () => {
    const site = newSite();
    const otherSite = newSite();
    const boardId = await board(site);
    await write(site, boardId, listed(site, [{ id: 'listed' }]));
    const orphans = await Promise.all(
      ['o-1', 'o-2', 'o-3'].map((id) => livePosting(site, id)),
    );
    const elsewhere = await livePosting(otherSite, 'o-1');

    let after = '';
    let closed = 0;
    for (;;) {
      const batch = await queue.run((tx) =>
        store.closeOrphans(tx, site, after),
      );
      closed += batch.closed;
      if (batch.lastId === null) {
        break;
      }
      after = batch.lastId;
    }

    expect(closed).toBe(3);
    const rows = await postings(site);
    for (const row of rows) {
      expect(row.expires_at === null).toBe(row.external_id === 'listed');
    }
    expect(rows.filter((row) => orphans.includes(row.id))).toHaveLength(3);
    const [other] = await postings(otherSite);
    expect(other).toMatchObject({ id: elsewhere, expires_at: null });
  });

  describe('the prune of closed postings', () => {
    /** Every batch of the prune of `site`, as the refresher runs it. */
    async function prune(site: BoardSite): Promise<number> {
      let after = '';
      let deleted = 0;
      for (;;) {
        const batch = await queue.run((tx) =>
          store.pruneClosed(tx, site, after),
        );
        deleted += batch.deleted;
        if (batch.lastId === null) {
          return deleted;
        }
        after = batch.lastId;
      }
    }

    /** Sets when the posting closed, `hours` ago (null: open). */
    async function closedHoursAgo(id: string, hours: number | null) {
      await prisma.$executeRaw`
        UPDATE "user_content"."job_postings"
        SET expires_at = CASE WHEN ${hours}::int IS NULL THEN NULL
                         ELSE now() - make_interval(hours => ${hours}::int) END
        WHERE id = ${id}
      `;
    }

    it('deletes only the postings closed over a day ago that no board lists and no user holds, with their state', async () => {
      const site = newSite();
      const otherSite = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [
          { id: 'gone' },
          { id: 'held' },
          { id: 'recent' },
          { id: 'open' },
          { id: 'listed' },
        ]),
      );
      // Unlisted by the read: closed by two reads without them.
      await write(site, boardId, listed(site, [{ id: 'listed' }]));
      await write(site, boardId, listed(site, [{ id: 'listed' }]));
      const byName = new Map(
        (await postings(site)).map((row) => [row.external_id, row.id]),
      );
      await closedHoursAgo(byName.get('gone')!, 25);
      await closedHoursAgo(byName.get('held')!, 25);
      await closedHoursAgo(byName.get('recent')!, 23);
      await closedHoursAgo(byName.get('open')!, null);
      // A provider's expiry on a posting a board still lists.
      await closedHoursAgo(byName.get('listed')!, 25);
      await prisma.userJobState.create({
        data: { auth0_user_id: USER, posting_id: byName.get('held')! },
      });
      const elsewhere = await livePosting(otherSite, 'gone');
      await closedHoursAgo(elsewhere, 25);

      expect(await prune(site)).toBe(1);

      expect((await postings(site)).map((row) => row.external_id)).toEqual([
        'held',
        'listed',
        'open',
        'recent',
      ]);
      const [state] = await prisma.$queryRaw<Array<{ states: number }>>`
        SELECT count(*)::int AS states
        FROM "user_content"."board_posting_state"
        WHERE posting_id = ${byName.get('gone')!}
      `;
      expect(state.states).toBe(0);
      expect(
        await prisma.userJobState.count({
          where: { posting_id: byName.get('held')! },
        }),
      ).toBe(1);
      expect((await postings(otherSite)).map((row) => row.id)).toEqual([
        elsewhere,
      ]);
    });

    it('the nightly cleanup leaves a closed board posting to the prune, however long unseen; the prune deletes it a day after closing', async () => {
      // A real board site: the cleanup knows the board sites by name. Its id
      // sorts after every random UUID, so the prune below, which starts
      // past every random UUID, reaches no other posting of the site.
      const site: BoardSite = 'greenhouse';
      const id = `ffffffff-ffff-4fff-8fff-${RUN}0000`;
      const past = 'ffffffff-ffff-4fff-8fff-000000000000';
      // Every time is before 2001, so no other row can match the cleanup.
      const cutoff = new Date('2001-01-01T00:00:00Z');
      const [{ others, beyond }] = await prisma.$queryRaw<
        Array<{ others: number; beyond: number }>
      >`
        SELECT count(*) FILTER (WHERE last_seen_at < ${cutoff})::int AS others,
               count(*) FILTER (WHERE source = ${site} AND id > ${past})::int
                 AS beyond
        FROM "user_content"."job_postings"
      `;
      expect([others, beyond]).toEqual([0, 0]);
      await prisma.$executeRaw`
        INSERT INTO "user_content"."job_postings"
          (id, source, external_id, title, company, description, url,
           content_hash, search_words, seniority, expires_at, first_seen_at,
           last_seen_at, created_at, updated_at)
        VALUES (${id}, ${site}, ${`${SITE_PREFIX}-closed`}, 'Engineer',
                'Closed Co', 'The text.', 'https://jobs.example', 'hash',
                ARRAY['engineer'], 'mid', now() - interval '25 hours',
                '2000-06-01', '2000-06-01', '2000-06-01', '2000-06-01')
      `;
      const postingsService = new JobPostingsService(
        asService,
        { debug: jest.fn(), warn: jest.fn() } as unknown as LoggerService,
        {} as ExchangeRatesService,
      );
      try {
        await expect(
          postingsService.deleteUnusedSeenBefore(cutoff),
        ).resolves.toBe(0);
        expect(await prisma.jobPosting.count({ where: { id } })).toBe(1);

        await expect(
          queue.run((tx) => store.pruneClosed(tx, site, past)),
        ).resolves.toEqual({ deleted: 1, lastId: id });
        expect(await prisma.jobPosting.count({ where: { id } })).toBe(0);
      } finally {
        await prisma.jobPosting.deleteMany({ where: { id } });
      }
    });

    it('keeps a posting whose job state a run writes while the prune waits on its lock', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: 'a' }, { id: 'kept' }]));
      await write(site, boardId, listed(site, [{ id: 'kept' }]));
      await write(site, boardId, listed(site, [{ id: 'kept' }]));
      const [posting] = (await postings(site)).filter(
        (row) => row.external_id === 'a',
      );
      await closedHoursAgo(posting.id, 25);

      // A run writer's transaction, on its own connection: it locks the
      // posting as the run writer does and adds the user's row, then waits.
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let wrote!: () => void;
      const written = new Promise<void>((resolve) => (wrote = resolve));
      const run = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`
            SELECT id FROM "user_content"."job_postings"
            WHERE id = ANY(${[posting.id]}::text[])
            ORDER BY id
            FOR KEY SHARE
          `;
          await tx.userJobState.create({
            data: { auth0_user_id: USER, posting_id: posting.id },
          });
          wrote();
          await released;
        },
        { timeout: 20_000 },
      );
      await written;
      const pruning = prune(site);
      try {
        for (let tries = 0; ; tries += 1) {
          const [{ waiting }] = await prisma.$queryRaw<
            Array<{ waiting: number }>
          >`
            SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE '%job_postings%'
          `;
          if (waiting > 0) {
            break;
          }
          if (tries === 200) {
            throw new Error('The prune never waited on the lock');
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      } finally {
        release();
      }
      await run;

      expect(await pruning).toBe(0);
      expect(
        (await postings(site)).map((row) => [row.id, row.external_id]),
      ).toEqual([
        [posting.id, 'a'],
        [expect.any(String), 'kept'],
      ]);
      expect(
        await prisma.userJobState.count({ where: { posting_id: posting.id } }),
      ).toBe(1);
    });
  });

  it('locks the stored postings of a batch in key order before writing, so a search upserting the same postings waits instead of deadlocking', async () => {
    const site = newSite();
    const boardId = await board(site);
    await write(site, boardId, listed(site, [{ id: 'a' }, { id: 'b' }]));
    await write(site, boardId, listed(site, [{ id: 'b' }]));
    await write(site, boardId, listed(site, [{ id: 'b' }]));
    const [a, b] = await postings(site);
    expect([a.external_id, a.expires_at !== null, b.external_id]).toEqual([
      'a',
      true,
      'b',
    ]);
    /** Resolves once some session waits on a lock of a posting. */
    const untilALockWait = async (): Promise<void> => {
      for (let tries = 0; tries < 200; tries += 1) {
        const [{ waiting }] = await prisma.$queryRaw<
          Array<{ waiting: number }>
        >`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE '%job_postings%'
        `;
        if (waiting > 0) {
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('The board write never waited on a lock');
    };

    // A search upsert of [a, b] in key order, one row at a time: it holds a
    // while the board write reopens a and rewrites b (a new title).
    let boardWrite: Promise<unknown> = Promise.resolve();
    const search = prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          UPDATE "user_content"."job_postings"
          SET last_seen_at = now() AT TIME ZONE 'UTC' WHERE id = ${a.id}
        `;
        boardWrite = write(
          site,
          boardId,
          listed(site, [{ id: 'a' }, { id: 'b', title: 'Staff Engineer' }]),
        );
        boardWrite.catch(() => undefined);
        await untilALockWait();
        await tx.$executeRaw`
          UPDATE "user_content"."job_postings"
          SET last_seen_at = now() AT TIME ZONE 'UTC' WHERE id = ${b.id}
        `;
      },
      { timeout: 20_000 },
    );
    // Each side's outcome: fulfilled, or the end of its error (40P01 for a
    // deadlock).
    const outcome = (settled: PromiseSettledResult<unknown>): string =>
      settled.status === 'fulfilled'
        ? 'fulfilled'
        : String((settled.reason as Error).message).slice(-160);
    const [searched] = await Promise.allSettled([search]);
    const [boarded] = await Promise.allSettled([boardWrite]);

    expect([outcome(searched), outcome(boarded)]).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    const after = await postings(site);
    expect(
      after.map((row) => [row.external_id, row.expires_at, row.title]),
    ).toEqual([
      ['a', null, 'Engineer a'],
      ['b', null, 'Staff Engineer'],
    ]);
  });

  describe('claims', () => {
    it('counts an unfinished read and moves the board on; a release undoes it', async () => {
      const site = newSite();
      const boardId = await board(site);
      const now = new Date();
      const state = () =>
        prisma.$queryRaw<
          Array<{
            unfinished_reads: number;
            next_refresh_at: Date | null;
            read_started_at: Date | null;
          }>
        >`
          SELECT unfinished_reads, next_refresh_at, read_started_at
          FROM "user_content"."company_boards" WHERE id = ${boardId}
        `;

      expect(await queue.run((tx) => store.claim(tx, boardId, now))).toBe(true);
      let [row] = await state();
      expect(row.unfinished_reads).toBe(1);
      expect(row.read_started_at).toEqual(now);
      expect(row.next_refresh_at!.getTime()).toBeGreaterThan(now.getTime());

      await queue.run((tx) => store.releaseClaim(tx, boardId));
      [row] = await state();
      expect(row).toMatchObject({ unfinished_reads: 0, next_refresh_at: now });

      await queue.run((tx) => store.claim(tx, boardId, now));
      await queue.run((tx) => store.claim(tx, boardId, now));
      expect(await store.quarantinedBoards(site, 2)).toEqual(['acme']);
    });
  });

  it('rolls a write back once the lease is lost', async () => {
    const site = newSite();
    const boardId = await board(site);
    const other = new (class extends BackgroundLeaseService {
      protected readonly leaseName = `board-jobs-test-${RUN}`;
    })(asService);
    await prisma.$executeRaw`
      UPDATE "user_content"."background_leases"
      SET expires_at = now() - interval '1 second'
      WHERE name = ${`board-jobs-test-${RUN}`}
    `;
    expect(await other.acquire(`other-${RUN}`)).not.toBeNull();

    await expect(
      write(site, boardId, listed(site, [{ id: '1' }])),
    ).rejects.toBeInstanceOf(BoardLeaseLostError);

    expect(await postings(site)).toEqual([]);
    expect(await listings(site)).toEqual([]);
    const [boardRow] = await prisma.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM "user_content"."company_boards" WHERE id = ${boardId}
    `;
    expect(boardRow.status).toBe('pending');
    // Hand the lease back for any test after this one.
    await other.release();
    expect(await lease.acquire(`run-${RUN}`)).not.toBeNull();
  });
});
