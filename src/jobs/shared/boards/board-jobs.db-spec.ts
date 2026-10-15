/**
 * Real-database checks of the board index's job storage: a board write
 * inserts (raw inserts supplying `id` and `updated_at`), leaves an
 * unchanged job unwritten (the WHERE rule), rewrites a changed one, closes
 * a job after two missed reads and expires its posting, bumps the postings
 * of listed jobs, leaves a shared id to the board that stored it first,
 * parks failed descriptions until the next list read, orders the
 * description backlog, latches a site warm, and rolls a guarded write back
 * once the lease is lost.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_BOARDS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/shared/boards --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every board, job, posting and site row it writes uses its own random
 * site names, and is deleted afterwards. No job board is called.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { JobListing } from '../../types/job.types';
import {
  BackgroundLeaseService,
  BoardLeaseLostError,
} from './background-lease.service';
import { BoardJobsStore } from './board-jobs.store';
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
const DAY = 24 * 60 * 60 * 1000;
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

interface JobRow {
  id: string;
  board_id: string;
  external_id: string;
  title: string;
  url: string;
  description: string | null;
  description_source_updated_at: Date | null;
  missed_reads: number;
  description_failures: number;
  description_failed_at: Date | null;
  first_seen_at: Date;
  updated_at: Date;
  xmin: string;
  search_words: string[];
}

describe('board index job storage on a real database (5899)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const asService = prisma as unknown as PrismaService;
  const registry = new BoardRegistryService(asService);
  const store = new BoardJobsStore(asService);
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

  async function jobs(site: BoardSite): Promise<JobRow[]> {
    return prisma.$queryRaw<JobRow[]>`
      SELECT id, board_id, external_id, title, url, description,
             description_source_updated_at, missed_reads, description_failures,
             description_failed_at, first_seen_at, updated_at, xmin::text,
             search_words
      FROM "user_content"."board_jobs" WHERE site = ${site}
      ORDER BY external_id
    `;
  }

  function write(
    site: BoardSite,
    boardId: string,
    read: BoardRead,
    now = new Date(),
  ) {
    return queue.run((tx) =>
      store.writeBoardRead(tx, site, boardId, read, now),
    );
  }

  async function posting(
    site: string,
    externalId: string,
    expiresAt: Date | null,
  ) {
    await prisma.$executeRaw`
      INSERT INTO "user_content"."job_postings"
        (id, source, external_id, title, company, description, url,
         content_hash, expires_at, last_seen_at, created_at, updated_at)
      VALUES (gen_random_uuid()::text, ${site}, ${externalId}, 'Engineer',
              'Acme', 'A job.', 'https://jobs.example', 'hash',
              ${expiresAt}::timestamptz,
              now() AT TIME ZONE 'UTC' - interval '10 days',
              now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
    `;
  }

  async function postingRow(site: string, externalId: string) {
    const [row] = await prisma.$queryRaw<
      Array<{ expires_at: Date | null; last_seen_at: Date }>
    >`
      SELECT expires_at, last_seen_at FROM "user_content"."job_postings"
      WHERE source = ${site} AND external_id = ${externalId}
    `;
    return row;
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
      WHERE name LIKE ${`board-jobs-test-${RUN}%`}
    `;
    await prisma.$disconnect();
  });

  describe('a board write', () => {
    it('inserts every job with an id, updated_at and its title words, and names the board from its feed', async () => {
      const site = newSite();
      const boardId = await board(site);
      const before = Date.now();

      const result = await write(
        site,
        boardId,
        listed(
          site,
          [{ id: '1' }, { id: '2', title: 'Front-End Developers' }],
          'Acme Inc',
        ),
      );

      expect(result).toEqual({
        status: 'active',
        listed: 2,
        added: 2,
        rewritten: 0,
        closed: 0,
        shared: 0,
      });
      const rows = await jobs(site);
      expect(rows.map((row) => row.id)).toEqual([
        expect.stringMatching(/^[0-9a-f-]{36}$/),
        expect.stringMatching(/^[0-9a-f-]{36}$/),
      ]);
      for (const row of rows) {
        // updated_at is UTC without a time zone; read as UTC by the driver.
        expect(Math.abs(row.updated_at.getTime() - before)).toBeLessThan(
          60_000,
        );
        expect(Math.abs(row.first_seen_at.getTime() - before)).toBeLessThan(
          60_000,
        );
      }
      expect(rows[1].search_words).toEqual([
        'front',
        'end',
        'frontend',
        'developer',
        'enddeveloper',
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
        open_jobs: 2,
        company_name: 'Acme Inc',
        company_name_source: 'feed',
        unfinished_reads: 0,
      });
      expect(boardRow.next_refresh_at.getTime()).toBeGreaterThan(
        before + DAY - 5 * 60 * 60 * 1000,
      );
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
        );
      });

      const [row] = await jobs(site);
      expect(Math.abs(row.updated_at.getTime() - Date.now())).toBeLessThan(
        60_000,
      );
      expect(Math.abs(row.first_seen_at.getTime() - Date.now())).toBeLessThan(
        60_000,
      );
    });

    it('does not rewrite an unchanged job, even when the same text is sent again', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      const first = await jobs(site);

      const again = await write(
        site,
        boardId,
        listed(site, [{ id: '1' }, { id: '2' }]),
      );

      expect(again).toMatchObject({ added: 0, rewritten: 0 });
      const second = await jobs(site);
      expect(second.map((row) => row.xmin)).toEqual(
        first.map((row) => row.xmin),
      );
      expect(second.map((row) => row.updated_at)).toEqual(
        first.map((row) => row.updated_at),
      );
    });

    it('rewrites a changed job, keeping its text when the read has none', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      const first = await jobs(site);

      const result = await write(
        site,
        boardId,
        listed(site, [
          { id: '1', title: 'Staff Engineer', description: null },
          { id: '2', description: null },
        ]),
      );

      expect(result).toMatchObject({ added: 0, rewritten: 1 });
      const rows = await jobs(site);
      expect(rows[0]).toMatchObject({
        title: 'Staff Engineer',
        description: 'The text.',
      });
      expect(rows[0].xmin).not.toBe(first[0].xmin);
      expect(rows[1].xmin).toBe(first[1].xmin);
    });

    it('rewrites a job whose new text differs, and records what it was read for', async () => {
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
      expect((await jobs(site))[0]).toMatchObject({
        description: 'New text.',
        description_source_updated_at: edited,
      });
    });

    it('keeps a job page URL a detail gave when the list has none', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(
        site,
        boardId,
        listed(site, [{ id: '1', url: '', description: null }]),
      );
      const [row] = await jobs(site);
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

      expect((await jobs(site))[0]).toMatchObject({
        title: 'Renamed',
        url: 'https://jobs.example/p/1',
        description: 'Detail text.',
      });
    });
  });

  describe('closing and postings', () => {
    it('closes a job after two reads without it, expiring its posting; a listed job is seen again', async () => {
      const site = newSite();
      const boardId = await board(site);
      await posting(site, '1', null);
      await posting(site, '2', new Date(Date.now() - DAY));
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));

      const bumped = await postingRow(site, '2');
      expect(bumped.expires_at).toBeNull();
      expect(Date.now() - bumped.last_seen_at.getTime()).toBeLessThan(60_000);

      const once = await write(site, boardId, listed(site, [{ id: '2' }]));
      expect(once.closed).toBe(0);
      expect(
        (await jobs(site)).map((row) => [row.external_id, row.missed_reads]),
      ).toEqual([
        ['1', 1],
        ['2', 0],
      ]);
      expect((await postingRow(site, '1')).expires_at).toBeNull();

      const twice = await write(site, boardId, listed(site, [{ id: '2' }]));
      expect(twice.closed).toBe(1);
      expect((await jobs(site)).map((row) => row.external_id)).toEqual(['2']);
      const closed = await postingRow(site, '1');
      expect(Date.now() - closed.expires_at!.getTime()).toBeLessThan(60_000);
    });

    it('resets the count of a job listed again after one miss', async () => {
      const site = newSite();
      const boardId = await board(site);
      await write(site, boardId, listed(site, [{ id: '1' }, { id: '2' }]));
      await write(site, boardId, listed(site, [{ id: '2' }]));

      const back = await write(
        site,
        boardId,
        listed(site, [{ id: '1' }, { id: '2' }]),
      );

      expect(back).toMatchObject({ rewritten: 1, closed: 0 });
      expect((await jobs(site)).map((row) => row.missed_reads)).toEqual([0, 0]);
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
      expect(await jobs(site)).toEqual([]);
    });
  });

  it('leaves a shared id to the board that stored it first, until it closes there', async () => {
    const site = newSite();
    const first = await board(site, 'first');
    const second = await board(site, 'second');
    await write(site, first, listed(site, [{ id: 's', title: 'Shared Role' }]));

    const other = await write(
      site,
      second,
      listed(site, [{ id: 's', title: 'Other Name' }, { id: 'own' }]),
    );
    expect(other).toMatchObject({ added: 1, rewritten: 0, shared: 1 });
    await write(site, second, listed(site, [{ id: 'own' }]));
    await write(site, second, listed(site, [{ id: 'own' }]));
    let rows = await jobs(site);
    expect(rows.find((row) => row.external_id === 's')).toMatchObject({
      board_id: first,
      title: 'Shared Role',
      missed_reads: 0,
    });

    await write(site, first, listed(site, []));
    await write(site, first, listed(site, []));
    const taken = await write(
      site,
      second,
      listed(site, [{ id: 's', title: 'Other Name' }, { id: 'own' }]),
    );

    expect(taken).toMatchObject({ added: 1, shared: 0 });
    rows = await jobs(site);
    expect(rows.find((row) => row.external_id === 's')).toMatchObject({
      board_id: second,
      title: 'Other Name',
    });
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
      const [parked] = await jobs(site);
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

      expect((await jobs(site))[0].description_failed_at).toBeNull();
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
      expect(
        (await store.nextDescriptionBatch(site, cutoff, 2)).map(
          (job) => job.externalId,
        ),
      ).toEqual(['newer-remote', 'new-remote']);
    });

    it('writes fetched texts and marks failed calls', async () => {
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
      const [a, b] = await jobs(site);

      await queue.run((tx) =>
        store.writeDescriptions(tx, [
          {
            id: a.id,
            description: 'Text\u0000 A',
            url: 'https://jobs.example/a',
          },
          { id: b.id, failed: true },
        ]),
      );

      const [doneRow, failedRow] = await jobs(site);
      expect(doneRow).toMatchObject({
        description: 'Text A',
        url: 'https://jobs.example/a',
        description_source_updated_at: edited,
      });
      expect(failedRow).toMatchObject({
        description: null,
        description_failures: 1,
      });
      expect(failedRow.description_failed_at).toBeInstanceOf(Date);
      expect(
        await store.undescribed(site, new Date('2026-09-01T00:00:00Z')),
      ).toEqual({
        waiting: 1,
        recent: 1,
      });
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
      const [, second] = await jobs(site);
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
          office_names: string[];
          details: Record<string, unknown>;
        }>
      >`
        SELECT title, company, description, url, office_names, details
        FROM "user_content"."board_jobs" WHERE site = ${site}
        ORDER BY external_id
      `;
      expect(rows[0]).toMatchObject({
        title: 'Engineer � Lead',
        company: 'Acme �',
        description: 'Text � end \u{1F600}',
        office_names: ['Office �'],
      });
      expect(rows[0].details.employmentType).toBe('FULL�TIME');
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
    });

    it('in a job id, still matches the stored job: listed, parked, never closed', async () => {
      const site = newSite();
      const boardId = await board(site);
      const id = 'job-\ud83d';
      await posting(site, 'job-�', new Date('2026-10-01T00:00:00Z'));

      for (let read = 0; read < 3; read += 1) {
        await write(
          site,
          boardId,
          listed(site, [{ id, failed: true, description: null }]),
        );
      }

      const [row] = await jobs(site);
      expect(row).toMatchObject({
        external_id: 'job-�',
        missed_reads: 0,
        description_failures: 3,
      });
      expect((await postingRow(site, 'job-�')).expires_at).toBeNull();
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

    it('ignores a quarantined pending board', async () => {
      const site = newSite();
      const stuck = await board(site, 'stuck');
      await prisma.$executeRaw`
        UPDATE "user_content"."company_boards"
        SET unfinished_reads = 2 WHERE id = ${stuck}
      `;

      expect(
        await queue
          .run((tx) => store.finishSite(tx, site, cutoff))
          .then((w) => w.warmAt),
      ).toEqual(expect.any(Date));
    });

    it('waits for pending starter boards and recent jobs without a text, then never clears', async () => {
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
          { id: 'recent', description: null },
          {
            id: 'old',
            description: null,
            postedAt: new Date('2026-08-01T00:00:00Z'),
          },
        ]),
      );
      expect(
        await queue
          .run((tx) => store.finishSite(tx, site, cutoff))
          .then((w) => w.warmAt),
      ).toBeNull();

      const [, recent] = await jobs(site);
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

    expect(await jobs(site)).toEqual([]);
    const [boardRow] = await prisma.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM "user_content"."company_boards" WHERE id = ${boardId}
    `;
    expect(boardRow.status).toBe('pending');
    // Hand the lease back for any test after this one.
    await other.release();
    expect(await lease.acquire(`run-${RUN}`)).not.toBeNull();
  });
});
