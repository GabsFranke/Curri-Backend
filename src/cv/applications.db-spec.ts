/**
 * Real-database checks of the applications tracker: the backfills of
 * migration 20261027100000_application_tracker (owner, stage, history,
 * updated_at kept), a deleted CV keeping its applications without a CV,
 * and ApplicationsService (only the caller's rows, each with its CV; a
 * status change writing one event and the stage of the rule; CV counts;
 * the per-CV scope of the deprecated routes; two changes at once).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   CV_BULK_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/cv --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * The checks write rows of two users made for the run, deleted with
 * everything under them at the end. The migration's backfill statements
 * touch every application, so their check runs in a transaction that is
 * rolled back.
 */
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CvApplicationPriority,
  CvApplicationStage,
  CvApplicationStatus,
  CvStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import { NotFoundException, ValidationPipe } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { ApplicationsService } from './applications.service';
import { UpdateApplicationDto } from './dto/applications.dto';

jest.setTimeout(120_000);

const DB_URL = process.env.CV_BULK_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set CV_BULK_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const USER = `auth0|applications-test-${RUN}`;
const OTHER = `auth0|applications-test-other-${RUN}`;
const MIGRATION = join(
  __dirname,
  '../../prisma/migrations/20261027100000_application_tracker/migration.sql',
);

const { APPLIED, INTERVIEWING, OFFER, REJECTED, WITHDRAWN, ACCEPTED } =
  CvApplicationStatus;

/** Thrown at the end of the backfill check's transaction to roll it back. */
class Rollback extends Error {}

describe('Applications tracker on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  } as unknown as LoggerService;
  const service = new ApplicationsService(
    prisma as unknown as PrismaService,
    logger,
  );
  let templateId = '';

  const createCv = async (user = USER, cvName = 'Backend CV') =>
    (
      await prisma.cvMetadata.create({
        data: {
          auth0_user_id: user,
          cv_name: cvName,
          template_id: templateId,
          status: CvStatus.DRAFT,
        },
      })
    ).id;

  const applicationCount = async (cvId: string) =>
    (
      await prisma.cvMetadata.findUniqueOrThrow({
        where: { id: cvId },
        select: { application_count: true },
      })
    ).application_count;

  const add = async (
    fields: { status?: CvApplicationStatus; cv_id?: string } = {},
    user = USER,
    applicationDate = '2026-10-01T00:00:00.000Z',
  ) =>
    (
      await service.createApplication(user, {
        company_name: `Acme ${RUN}`,
        application_date: applicationDate,
        ...fields,
      })
    ).application;

  /** A Jobs For You posting made for the run, deleted at the end. */
  const createPosting = async (n: string, url = `https://example.test/${n}`) =>
    (
      await prisma.jobPosting.create({
        data: {
          source: `applications-test-${RUN}`,
          external_id: n,
          title: `Engineer ${n}`,
          company: `Globex ${n}`,
          description: `Description ${n}`,
          url,
          content_hash: `hash-${RUN}-${n}`,
          search_words: [],
        },
      })
    ).id;

  const events = (applicationId: string) =>
    prisma.cvApplicationEvent.findMany({
      where: { application_id: applicationId },
      orderBy: { created_at: 'asc' },
      select: { from_status: true, to_status: true },
    });

  beforeAll(async () => {
    await prisma.appUser.createMany({
      data: [
        { auth0_user_id: USER, email: `applications-${RUN}@example.test` },
        {
          auth0_user_id: OTHER,
          email: `applications-other-${RUN}@example.test`,
        },
      ],
    });
    templateId = (
      await prisma.template.create({
        data: { name: `applications-test-${RUN}` },
      })
    ).id;
  });

  afterAll(async () => {
    // CVs, applications and their events go with their user.
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [USER, OTHER] } },
    });
    await prisma.template.deleteMany({ where: { id: templateId } });
    await prisma.jobPosting.deleteMany({
      where: { source: `applications-test-${RUN}` },
    });
    const [{ left }] = await prisma.$queryRaw<Array<{ left: number }>>`
      SELECT count(*)::int AS left FROM "user_content"."cv_applications"
      WHERE auth0_user_id IN (${USER}, ${OTHER})
    `;
    await prisma.$disconnect();
    expect(left).toBe(0);
  });

  it('backfills the owner, the stage and the history of applications stored before the tracker, keeping updated_at', async () => {
    // The migration's UPDATE and INSERT statements, in order.
    const backfills = readFileSync(MIGRATION, 'utf8')
      .split('\n')
      .filter((line) => !line.startsWith('--'))
      .join('\n')
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => /^(UPDATE|INSERT)\b/.test(statement));
    expect(backfills).toHaveLength(5);

    const cvA = await createCv();
    const cvB = await createCv(USER, 'Frontend CV');
    const updatedAt = new Date('2026-09-20T00:00:00.000Z');
    const outcome = prisma.$transaction(
      async (tx) => {
        // As stored before the migration: no events, the default stage, and
        // an owner that is not yet the CV's.
        const insert = async (
          cvId: string,
          status: CvApplicationStatus,
          applicationDate: string,
        ) =>
          (
            await tx.cvApplication.create({
              data: {
                auth0_user_id: OTHER,
                cv_metadata_id: cvId,
                company_name: `Backfill ${status}`,
                application_date: new Date(applicationDate),
                status,
                updated_at: updatedAt,
              },
            })
          ).id;
        const ids = {
          [APPLIED]: await insert(cvA, APPLIED, '2026-09-01T00:00:00.000Z'),
          [INTERVIEWING]: await insert(
            cvA,
            INTERVIEWING,
            '2026-09-02T00:00:00.000Z',
          ),
          [OFFER]: await insert(cvA, OFFER, '2026-09-03T00:00:00.000Z'),
          [REJECTED]: await insert(cvB, REJECTED, '2026-09-04T00:00:00.000Z'),
          [WITHDRAWN]: await insert(cvB, WITHDRAWN, '2026-09-05T00:00:00.000Z'),
          // Applied after its last update: both events at its date.
          [ACCEPTED]: await insert(cvB, ACCEPTED, '2026-10-05T00:00:00.000Z'),
        };
        // Dated in the future: both events at the migration's time.
        const future = await insert(cvB, REJECTED, '2099-01-01T00:00:00.000Z');

        for (const statement of backfills) {
          await tx.$executeRawUnsafe(statement);
        }

        // now() is the transaction's start, the time the migration runs at.
        const [{ migratedAt }] = await tx.$queryRaw<
          Array<{ migratedAt: Date }>
        >`SELECT (now() AT TIME ZONE 'UTC')::timestamp(3) AS "migratedAt"`;
        expect(
          await tx.cvApplicationEvent.findMany({
            where: { application_id: future },
            orderBy: [
              { created_at: 'asc' },
              { from_status: { sort: 'asc', nulls: 'first' } },
            ],
            select: { from_status: true, to_status: true, created_at: true },
          }),
        ).toEqual([
          { from_status: null, to_status: APPLIED, created_at: migratedAt },
          { from_status: APPLIED, to_status: REJECTED, created_at: migratedAt },
        ]);

        const rows = await tx.cvApplication.findMany({
          where: { id: { in: Object.values(ids) } },
          include: {
            events: {
              orderBy: [
                { created_at: 'asc' },
                { from_status: { sort: 'asc', nulls: 'first' } },
              ],
              select: { from_status: true, to_status: true, created_at: true },
            },
          },
        });
        const byStatus = new Map(rows.map((row) => [row.status, row]));
        expect(rows.map((row) => row.auth0_user_id)).toEqual(
          rows.map(() => USER),
        );
        expect(rows.map((row) => row.updated_at)).toEqual(
          rows.map(() => updatedAt),
        );
        expect(
          Object.fromEntries(rows.map((row) => [row.status, row.stage])),
        ).toEqual({
          [APPLIED]: CvApplicationStage.APPLIED,
          [INTERVIEWING]: CvApplicationStage.INTERVIEWING,
          [OFFER]: CvApplicationStage.OFFER,
          [REJECTED]: CvApplicationStage.APPLIED,
          [WITHDRAWN]: CvApplicationStage.APPLIED,
          [ACCEPTED]: CvApplicationStage.OFFER,
        });
        expect(byStatus.get(APPLIED)?.events).toEqual([
          {
            from_status: null,
            to_status: APPLIED,
            created_at: new Date('2026-09-01T00:00:00.000Z'),
          },
        ]);
        expect(byStatus.get(REJECTED)?.events).toEqual([
          {
            from_status: null,
            to_status: APPLIED,
            created_at: new Date('2026-09-04T00:00:00.000Z'),
          },
          { from_status: APPLIED, to_status: REJECTED, created_at: updatedAt },
        ]);
        expect(byStatus.get(ACCEPTED)?.events).toEqual([
          {
            from_status: null,
            to_status: APPLIED,
            created_at: new Date('2026-10-05T00:00:00.000Z'),
          },
          {
            from_status: APPLIED,
            to_status: ACCEPTED,
            created_at: new Date('2026-10-05T00:00:00.000Z'),
          },
        ]);
        throw new Rollback();
      },
      { timeout: 60_000, maxWait: 10_000 },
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
  });

  it('keeps the applications of a deleted CV, without a CV', async () => {
    const cvId = await createCv();
    const { id } = await add({ cv_id: cvId });

    await prisma.cvMetadata.delete({ where: { id: cvId } });

    const application = await service.getApplication(USER, id);
    expect(application.cv_metadata_id).toBeNull();
    expect(application.cv).toBeNull();
    expect(application.events).toHaveLength(1);
  });

  it("lists only the caller's applications, newest application date first, each with its CV", async () => {
    const cvId = await createCv(USER, 'Data CV');
    const older = await add({ cv_id: cvId }, USER, '2026-08-01T00:00:00.000Z');
    const newer = await add({}, USER, '2026-11-01T00:00:00.000Z');
    const sameDayLater = await add({}, USER, '2026-11-01T00:00:00.000Z');
    const foreign = await add({}, OTHER);

    const listed = await service.listApplications(USER);

    const ids = listed.map((application) => application.id);
    expect(ids).not.toContain(foreign.id);
    expect(ids.indexOf(sameDayLater.id)).toBeLessThan(ids.indexOf(newer.id));
    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id));
    expect(listed.find((a) => a.id === older.id)?.cv).toEqual({
      id: cvId,
      cv_name: 'Data CV',
    });
    expect(listed.find((a) => a.id === newer.id)?.cv).toBeNull();
    await expect(service.getApplication(USER, foreign.id)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('keeps the stage INTERVIEWING when an interviewing application is rejected, with one event per status change', async () => {
    const { id } = await add({ status: INTERVIEWING });

    const rejected = await service.updateApplication(USER, id, {
      status: REJECTED,
    });
    await service.updateApplication(USER, id, { status: REJECTED });
    await service.updateApplication(USER, id, { notes: 'Not this time' });

    expect(rejected).toMatchObject({
      status: REJECTED,
      stage: CvApplicationStage.INTERVIEWING,
    });
    expect(await events(id)).toEqual([
      { from_status: null, to_status: INTERVIEWING },
      { from_status: INTERVIEWING, to_status: REJECTED },
    ]);
  });

  it('dates each status change after the one before, even one dated ahead of the clock', async () => {
    const { id } = await add();
    // Two changes in a row, as fast as they go.
    await service.updateApplication(USER, id, { status: INTERVIEWING });
    await service.updateApplication(USER, id, { status: OFFER });
    // An event dated ahead of this clock, as by a server whose clock is.
    const ahead = new Date(Date.now() + 60 * 60 * 1000);
    await prisma.cvApplicationEvent.updateMany({
      where: { application_id: id, to_status: OFFER },
      data: { created_at: ahead },
    });
    await service.updateApplication(USER, id, { status: ACCEPTED });

    const { events: history } = await service.getApplication(USER, id);
    expect(history.map((e) => [e.from_status, e.to_status])).toEqual([
      [null, APPLIED],
      [APPLIED, INTERVIEWING],
      [INTERVIEWING, OFFER],
      [OFFER, ACCEPTED],
    ]);
    const times = history.map((e) => e.created_at.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
    expect(history[3].created_at).toEqual(new Date(ahead.getTime() + 1));
  });

  it('takes the stage from the status a release before the stage column moved to', async () => {
    const { id } = await add();
    // The previous release, running between the migration and the deploy,
    // writes the status alone.
    await prisma.$executeRaw`
      UPDATE "user_content"."cv_applications"
      SET status = 'INTERVIEWING'
      WHERE id = ${id}
    `;

    const rejected = await service.updateApplication(USER, id, {
      status: REJECTED,
    });

    expect(rejected).toMatchObject({
      status: REJECTED,
      stage: CvApplicationStage.INTERVIEWING,
    });
    expect(await events(id)).toEqual([
      { from_status: null, to_status: APPLIED },
      { from_status: INTERVIEWING, to_status: REJECTED },
    ]);
  });

  it("counts an application on its CV through create, a CV change, a removed CV and delete, and refuses another user's CV", async () => {
    const cvA = await createCv();
    const cvB = await createCv();
    const foreignCv = await createCv(OTHER);

    const { id } = await add({ cv_id: cvA });
    expect([await applicationCount(cvA), await applicationCount(cvB)]).toEqual([
      1, 0,
    ]);

    const moved = await service.updateApplication(USER, id, { cv_id: cvB });
    expect(moved.cv?.id).toBe(cvB);
    expect([await applicationCount(cvA), await applicationCount(cvB)]).toEqual([
      0, 1,
    ]);

    await expect(
      service.updateApplication(USER, id, { cv_id: foreignCv }),
    ).rejects.toThrow(NotFoundException);
    await expect(add({ cv_id: foreignCv })).rejects.toThrow(NotFoundException);
    expect(await applicationCount(foreignCv)).toBe(0);
    expect(
      await prisma.cvApplication.count({
        where: { cv_metadata_id: foreignCv },
      }),
    ).toBe(0);

    const removed = await service.updateApplication(USER, id, { cv_id: null });
    expect(removed.cv).toBeNull();
    expect(await applicationCount(cvB)).toBe(0);

    await service.updateApplication(USER, id, { cv_id: cvA });
    await service.deleteApplication(USER, id);
    expect(await applicationCount(cvA)).toBe(0);
    expect(await prisma.cvApplication.count({ where: { id } })).toBe(0);
    expect(await events(id)).toEqual([]);
  });

  it("keeps the CV's updated_at through create, a CV change and delete, so an open editor does not lock", async () => {
    const cvA = await createCv();
    const cvB = await createCv();
    const stamp = async (cvId: string) =>
      (
        await prisma.cvMetadata.findUniqueOrThrow({
          where: { id: cvId },
          select: { updated_at: true },
        })
      ).updated_at.getTime();
    const before = [await stamp(cvA), await stamp(cvB)];

    const { id } = await add({ cv_id: cvA });
    await service.updateApplication(USER, id, { cv_id: cvB });
    await service.updateApplication(USER, id, { cv_id: null });
    await service.updateApplication(USER, id, { cv_id: cvA });
    await service.deleteApplication(USER, id);

    expect([await stamp(cvA), await stamp(cvB)]).toEqual(before);
    expect([await applicationCount(cvA), await applicationCount(cvB)]).toEqual([
      0, 0,
    ]);
  });

  it('clears every optional field a PATCH body gives as null, and keeps the rest', async () => {
    // The app's global pipe (main.ts), as the PATCH body goes through it.
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    });
    const {
      application: { id },
    } = await service.createApplication(USER, {
      company_name: `Acme ${RUN}`,
      application_date: '2026-10-01T00:00:00.000Z',
      status: INTERVIEWING,
      job_title: 'Backend Engineer',
      notes: 'Referred by Sam',
      application_url: 'https://example.test/jobs/1',
      contact_person: 'Jane Smith',
      follow_up_date: '2026-10-15T00:00:00.000Z',
      priority: CvApplicationPriority.HIGH,
      source: 'LinkedIn',
    });
    const cleared = {
      job_title: null,
      notes: null,
      application_url: null,
      contact_person: null,
      follow_up_date: null,
      priority: null,
      source: null,
    };

    const body = (await pipe.transform(cleared, {
      type: 'body',
      metatype: UpdateApplicationDto,
    })) as UpdateApplicationDto;
    await service.updateApplication(USER, id, body);

    expect(
      await prisma.cvApplication.findUniqueOrThrow({
        where: { id },
        select: {
          ...Object.fromEntries(
            Object.keys(cleared).map((field) => [field, true]),
          ),
          company_name: true,
          application_date: true,
          status: true,
        },
      }),
    ).toEqual({
      ...cleared,
      company_name: `Acme ${RUN}`,
      application_date: new Date('2026-10-01T00:00:00.000Z'),
      status: INTERVIEWING,
    });
  });

  /** The application's row, events and the counts of `cvIds`, to compare. */
  const snapshot = async (id: string, cvIds: string[]) => ({
    application: await prisma.cvApplication.findUnique({ where: { id } }),
    events: await prisma.cvApplicationEvent.findMany({
      where: { application_id: id },
      orderBy: { created_at: 'asc' },
    }),
    counts: await Promise.all(cvIds.map(applicationCount)),
  });

  describe('from a Jobs For You posting', () => {
    const fromPosting = (postingId: string, user = USER, cvId?: string) =>
      service.createApplication(user, {
        posting_id: postingId,
        application_date: '2026-10-20T00:00:00.000Z',
        status: INTERVIEWING,
        cv_id: cvId,
      });

    it("makes one application per user and posting, with the posting's fields, and returns it unchanged after", async () => {
      const postingId = await createPosting('one-per-user');
      const cvId = await createCv();

      const first = await fromPosting(postingId, USER, cvId);
      const again = await service.createApplication(USER, {
        posting_id: postingId,
        application_date: '2026-10-21T00:00:00.000Z',
        status: REJECTED,
      });
      const other = await fromPosting(postingId, OTHER);

      expect(first.created).toBe(true);
      expect(first.application).toMatchObject({
        posting_id: postingId,
        company_name: 'Globex one-per-user',
        job_title: 'Engineer one-per-user',
        application_url: 'https://example.test/one-per-user',
        source: 'jobs-for-you',
        status: INTERVIEWING,
        stage: CvApplicationStage.INTERVIEWING,
        cv: { id: cvId, cv_name: 'Backend CV' },
      });
      expect(again).toEqual({ application: first.application, created: false });
      expect(await events(first.application.id)).toEqual([
        { from_status: null, to_status: INTERVIEWING },
      ]);
      expect(await applicationCount(cvId)).toBe(1);
      // Another user's application for the same posting is their own.
      expect(other.created).toBe(true);
      expect(other.application.id).not.toBe(first.application.id);
    });

    it('marks the job applied again when the user unmarked it and records the application again, unchanged', async () => {
      const postingId = await createPosting('unmarked');
      const savedAt = new Date('2026-10-10T00:00:00.000Z');
      await prisma.userJobState.create({
        data: { auth0_user_id: USER, posting_id: postingId, saved_at: savedAt },
      });
      const first = await fromPosting(postingId);
      const state = () =>
        prisma.userJobState.findUniqueOrThrow({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: USER,
              posting_id: postingId,
            },
          },
          select: { saved_at: true, applied_at: true },
        });
      // Unmarked applied in Jobs For You.
      await prisma.userJobState.updateMany({
        where: { auth0_user_id: USER, posting_id: postingId },
        data: { applied_at: null },
      });
      const before = new Date();

      const again = await service.createApplication(USER, {
        posting_id: postingId,
        application_date: '2026-10-21T00:00:00.000Z',
        status: REJECTED,
      });

      expect(again).toEqual({ application: first.application, created: false });
      const marks = await state();
      expect(marks.saved_at).toEqual(savedAt);
      expect(marks.applied_at?.getTime()).toBeGreaterThanOrEqual(
        before.getTime(),
      );
    });

    it('makes one application when two requests for the posting come at once', async () => {
      const postingId = await createPosting('at-once');
      const cvId = await createCv();

      // Both requests find no application, then wait on the CV another
      // transaction holds, so the second insert meets the first's row.
      let requests: Promise<Awaited<ReturnType<typeof fromPosting>>[]> =
        Promise.resolve([]);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT 1 FROM "user_content"."cv_metadata"
          WHERE id = ${cvId}
          FOR NO KEY UPDATE
        `;
        requests = Promise.all([
          fromPosting(postingId, USER, cvId),
          fromPosting(postingId, USER, cvId),
        ]);
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      const results = await requests;

      expect(results.map((r) => r.created).sort()).toEqual([false, true]);
      expect(results[0].application.id).toBe(results[1].application.id);
      expect(
        await prisma.cvApplication.count({
          where: { auth0_user_id: USER, posting_id: postingId },
        }),
      ).toBe(1);
      expect(await applicationCount(cvId)).toBe(1);
    });

    it('marks the job applied in Jobs For You, keeping its other marks, and adds a posting not in the feed as applied', async () => {
      const saved = await createPosting('saved');
      const appliedBefore = await createPosting('applied-before');
      const notInFeed = await createPosting('not-in-feed', '');
      const savedAt = new Date('2026-10-10T00:00:00.000Z');
      const seenAt = new Date('2026-10-11T00:00:00.000Z');
      const foundAt = new Date('2026-10-09T00:00:00.000Z');
      const appliedAt = new Date('2026-10-12T00:00:00.000Z');
      await prisma.userJobState.createMany({
        data: [
          {
            auth0_user_id: USER,
            posting_id: saved,
            saved_at: savedAt,
            seen_at: seenAt,
            first_found_at: foundAt,
            last_found_at: foundAt,
          },
          {
            auth0_user_id: USER,
            posting_id: appliedBefore,
            applied_at: appliedAt,
          },
        ],
      });
      const before = new Date();

      await fromPosting(saved);
      await fromPosting(appliedBefore);
      const made = await fromPosting(notInFeed);

      const state = (postingId: string) =>
        prisma.userJobState.findUniqueOrThrow({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: USER,
              posting_id: postingId,
            },
          },
        });
      const savedState = await state(saved);
      expect(savedState).toMatchObject({
        saved_at: savedAt,
        seen_at: seenAt,
        first_found_at: foundAt,
        last_found_at: foundAt,
        hidden_at: null,
      });
      expect(savedState.applied_at?.getTime()).toBeGreaterThanOrEqual(
        before.getTime(),
      );
      expect((await state(appliedBefore)).applied_at).toEqual(appliedAt);
      expect((await state(notInFeed)).applied_at).not.toBeNull();
      // The posting has no http(s) url.
      expect(made.application.application_url).toBeNull();
    });

    it('answers 404 for a posting that does not exist and writes nothing', async () => {
      const cvId = await createCv();
      const missing = randomUUID();

      await expect(fromPosting(missing, USER, cvId)).rejects.toThrow(
        NotFoundException,
      );
      expect(
        await prisma.cvApplication.count({ where: { posting_id: missing } }),
      ).toBe(0);
      expect(await applicationCount(cvId)).toBe(0);
    });

    it('puts a saved job back among the saved jobs when its application is deleted, keeping saved_at, through DELETE and bulk delete', async () => {
      const savedAt = new Date('2026-10-10T00:00:00.000Z');
      const [single, inBulk] = await Promise.all([
        createPosting('back-single'),
        createPosting('back-bulk'),
      ]);
      await prisma.userJobState.createMany({
        data: [single, inBulk].map((postingId) => ({
          auth0_user_id: USER,
          posting_id: postingId,
          saved_at: savedAt,
        })),
      });
      const savedIds = async () =>
        (await service.listSavedJobs(USER)).map((job) => job.posting_id);
      const marks = (postingId: string) =>
        prisma.userJobState.findUniqueOrThrow({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: USER,
              posting_id: postingId,
            },
          },
          select: { saved_at: true, applied_at: true },
        });

      const one = await fromPosting(single);
      const two = await fromPosting(inBulk);
      expect(await savedIds()).not.toEqual(expect.arrayContaining([single]));
      expect((await marks(single)).applied_at).not.toBeNull();

      await service.deleteApplication(USER, one.application.id);
      await service.applyBulkAction(USER, {
        action: 'delete',
        ids: [two.application.id],
      });

      expect(await savedIds()).toEqual(
        expect.arrayContaining([single, inBulk]),
      );
      for (const postingId of [single, inBulk]) {
        expect(await marks(postingId)).toEqual({
          saved_at: savedAt,
          applied_at: null,
        });
      }
    });

    it('answers 404 for a posting deleted while the application is made, and writes nothing', async () => {
      const postingId = await createPosting('deleted-meanwhile');
      const cvId = await createCv();

      // The request reads the posting while another transaction deletes
      // it, and goes on once that delete is committed.
      let request: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await tx.jobPosting.delete({ where: { id: postingId } });
        request = fromPosting(postingId, USER, cvId);
        await new Promise((resolve) => setTimeout(resolve, 500));
      });

      await expect(request).rejects.toThrow(NotFoundException);
      expect(
        await prisma.cvApplication.count({
          where: { company_name: 'Globex deleted-meanwhile' },
        }),
      ).toBe(0);
      expect(await applicationCount(cvId)).toBe(0);
    });

    it('names a posting with no company "Unknown company", and an empty title and url null', async () => {
      const postingId = (
        await prisma.jobPosting.create({
          data: {
            source: `applications-test-${RUN}`,
            external_id: 'empty-fields',
            title: '',
            company: '',
            description: 'Description',
            content_hash: `hash-${RUN}-empty-fields`,
            search_words: [],
          },
        })
      ).id;

      const { application } = await fromPosting(postingId);

      expect(application).toMatchObject({
        company_name: 'Unknown company',
        job_title: null,
        application_url: null,
      });
    });

    it('keeps the application of a deleted posting, without it', async () => {
      const postingId = await createPosting('deleted');
      const { application } = await fromPosting(postingId);

      await prisma.jobPosting.delete({ where: { id: postingId } });

      expect(
        (await service.getApplication(USER, application.id)).posting_id,
      ).toBeNull();
    });
  });

  it('lists the saved jobs not applied, hidden or tracked, newest saved first, naming only an existing tailored CV of the user', async () => {
    const at = (day: number) =>
      new Date(`2026-10-${String(day).padStart(2, '0')}T00:00:00.000Z`);
    const cvId = await createCv();
    const deletedCv = await createCv();
    const foreignCv = await createCv(OTHER);
    const [
      older,
      newer,
      tailored,
      deletedTailored,
      foreignTailored,
      notSaved,
      applied,
      hidden,
      tracked,
      trackedByOther,
    ] = await Promise.all(
      [
        'older',
        'newer',
        'tailored',
        'deleted-tailored',
        'foreign-tailored',
        'not-saved',
        'applied',
        'hidden',
        'tracked',
        'tracked-by-other',
      ].map((n) => createPosting(`saved-${n}`)),
    );
    const saved = (
      postingId: string,
      day: number,
      data: Partial<Prisma.UserJobStateCreateManyInput> = {},
    ) => ({
      auth0_user_id: USER,
      posting_id: postingId,
      saved_at: at(day),
      ...data,
    });
    await prisma.userJobState.createMany({
      data: [
        saved(older, 1),
        saved(newer, 9, { match_tier: 'strong', match_overall: 88 }),
        saved(tailored, 5, { tailored_cv_id: cvId }),
        saved(deletedTailored, 4, { tailored_cv_id: deletedCv }),
        saved(foreignTailored, 3, { tailored_cv_id: foreignCv }),
        saved(notSaved, 8, { saved_at: null }),
        saved(applied, 8, { applied_at: at(10) }),
        saved(hidden, 8, { hidden_at: at(10) }),
        saved(tracked, 8),
        saved(trackedByOther, 2),
        // Another user's saved job.
        { ...saved(older, 7), auth0_user_id: OTHER },
      ],
    });
    await prisma.cvApplication.createMany({
      data: [
        {
          auth0_user_id: USER,
          posting_id: tracked,
          company_name: 'Tracked',
          application_date: at(10),
        },
        {
          auth0_user_id: OTHER,
          posting_id: trackedByOther,
          company_name: 'Tracked by another user',
          application_date: at(10),
        },
      ],
    });
    await prisma.cvMetadata.delete({ where: { id: deletedCv } });
    // An application without a posting tracks none of them.
    await add();

    // Only this test's postings: other tests save jobs for the same users.
    const own = new Set([
      older,
      newer,
      tailored,
      deletedTailored,
      foreignTailored,
      notSaved,
      applied,
      hidden,
      tracked,
      trackedByOther,
    ]);
    const savedJobs = async (user: string) =>
      (await service.listSavedJobs(user)).filter((job) =>
        own.has(job.posting_id),
      );
    const jobs = await savedJobs(USER);

    expect(jobs.map((job) => [job.posting_id, job.tailored_cv_id])).toEqual([
      [newer, null],
      [tailored, cvId],
      [deletedTailored, null],
      [foreignTailored, null],
      [trackedByOther, null],
      [older, null],
    ]);
    expect(jobs[0]).toEqual({
      posting_id: newer,
      title: 'Engineer saved-newer',
      company: 'Globex saved-newer',
      location: '',
      is_remote: false,
      url: 'https://example.test/saved-newer',
      saved_at: at(9),
      match_tier: 'strong',
      match_overall: 88,
      tailored_cv_id: null,
    });
    expect((await savedJobs(OTHER)).map((job) => job.posting_id)).toEqual([
      older,
    ]);
  });

  describe('bulk', () => {
    it("moves the caller's applications each on its own, with an event only for a real change, and fails another user's and missing ids", async () => {
      const cvId = await createCv();
      const applied = await add({ cv_id: cvId });
      const interviewing = await add({ status: INTERVIEWING });
      const rejected = await add({ status: REJECTED });
      const foreign = await add({ status: INTERVIEWING }, OTHER);
      const missing = randomUUID();

      const result = await service.applyBulkAction(USER, {
        action: 'move',
        ids: [applied.id, foreign.id, interviewing.id, missing, rejected.id],
        status: REJECTED,
      });

      expect(result.succeeded).toEqual([
        applied.id,
        interviewing.id,
        rejected.id,
      ]);
      expect(result.failed).toEqual([
        { id: foreign.id, reason: 'not_found' },
        { id: missing, reason: 'not_found' },
      ]);
      expect(
        result.applications.map((a) => [a.id, a.status, a.stage, a.cv?.id]),
      ).toEqual([
        [applied.id, REJECTED, CvApplicationStage.APPLIED, cvId],
        [interviewing.id, REJECTED, CvApplicationStage.INTERVIEWING, undefined],
        [rejected.id, REJECTED, CvApplicationStage.APPLIED, undefined],
      ]);
      expect(await events(interviewing.id)).toEqual([
        { from_status: null, to_status: INTERVIEWING },
        { from_status: INTERVIEWING, to_status: REJECTED },
      ]);
      // Already rejected: no event.
      expect(await events(rejected.id)).toEqual([
        { from_status: null, to_status: REJECTED },
      ]);
      expect(
        await prisma.cvApplication.findUniqueOrThrow({
          where: { id: foreign.id },
          select: { status: true },
        }),
      ).toEqual({ status: INTERVIEWING });
      expect(await events(foreign.id)).toHaveLength(1);
      expect(await applicationCount(cvId)).toBe(1);
    });

    it("deletes the caller's applications each on its own, taking them off their CV, and leaves another user's", async () => {
      const cvId = await createCv();
      const withCv = await add({ cv_id: cvId });
      const withoutCv = await add();
      const foreign = await add({}, OTHER);

      const result = await service.applyBulkAction(USER, {
        action: 'delete',
        ids: [withCv.id, foreign.id, withoutCv.id],
      });

      expect(result).toEqual({
        succeeded: [withCv.id, withoutCv.id],
        failed: [{ id: foreign.id, reason: 'not_found' }],
        applications: [],
      });
      expect(
        await prisma.cvApplication.count({
          where: { id: { in: [withCv.id, withoutCv.id] } },
        }),
      ).toBe(0);
      expect(await events(withCv.id)).toEqual([]);
      expect(await applicationCount(cvId)).toBe(0);
      expect(
        await prisma.cvApplication.count({ where: { id: foreign.id } }),
      ).toBe(1);
    });
  });

  it("leaves another user's application, its events and the CV counts alone on PATCH and DELETE", async () => {
    const cvId = await createCv();
    const foreignCv = await createCv(OTHER);
    const { id } = await add({ cv_id: cvId, status: INTERVIEWING });
    const before = await snapshot(id, [cvId, foreignCv]);
    expect(before.counts).toEqual([1, 0]);

    await expect(
      service.updateApplication(OTHER, id, { status: REJECTED }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.updateApplication(OTHER, id, { cv_id: foreignCv }),
    ).rejects.toThrow(NotFoundException);
    await expect(service.deleteApplication(OTHER, id)).rejects.toThrow(
      NotFoundException,
    );

    expect(await snapshot(id, [cvId, foreignCv])).toEqual(before);
  });

  it("limits the deprecated per-CV routes to the CV's own applications", async () => {
    const cvA = await createCv();
    const cvB = await createCv();
    const ofA = await add({ cv_id: cvA });
    await add({ cv_id: cvB });

    const listed = await service.listApplications(USER, cvA);

    expect(listed.map((application) => application.id)).toEqual([ofA.id]);
    // Through the other CV of the same user: not found, nothing written.
    const before = await snapshot(ofA.id, [cvA, cvB]);
    await expect(
      service.updateApplication(USER, ofA.id, { status: REJECTED }, cvB),
    ).rejects.toThrow(NotFoundException);
    await expect(service.deleteApplication(USER, ofA.id, cvB)).rejects.toThrow(
      NotFoundException,
    );
    expect(await snapshot(ofA.id, [cvA, cvB])).toEqual(before);

    await expect(
      service.updateApplication(USER, ofA.id, { notes: 'x' }, cvA),
    ).resolves.toMatchObject({ notes: 'x' });
  });

  it('chains the events of two status changes sent at once', async () => {
    const { id } = await add();

    // Both changes start while another transaction holds the row, so they
    // reach it together when it is released.
    let changes: Promise<unknown> = Promise.resolve();
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM "user_content"."cv_applications"
        WHERE id = ${id}
        FOR NO KEY UPDATE
      `;
      changes = Promise.all([
        service.updateApplication(USER, id, { status: INTERVIEWING }),
        service.updateApplication(USER, id, { status: REJECTED }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    await changes;

    // The second change read the status the first one wrote.
    const history = await events(id);
    expect(history).toHaveLength(3);
    expect(history[1].from_status).toBe(history[0].to_status);
    expect(history[2].from_status).toBe(history[1].to_status);
    const { status, stage } = await prisma.cvApplication.findUniqueOrThrow({
      where: { id },
    });
    expect(status).toBe(history[2].to_status);
    expect(stage).toBe(CvApplicationStage.INTERVIEWING);
  });

  it('moves two applications between two CVs in opposite directions at once without a deadlock', async () => {
    const cvA = await createCv();
    const cvB = await createCv();
    const first = await add({ cv_id: cvA });
    const second = await add({ cv_id: cvB });

    // Both moves start while another transaction holds the two CVs, so they
    // reach the counts together when it is released.
    let moves: Promise<unknown> = Promise.resolve();
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT 1 FROM "user_content"."cv_metadata"
        WHERE id IN (${cvA}, ${cvB})
        FOR NO KEY UPDATE
      `;
      moves = Promise.all([
        service.updateApplication(USER, first.id, { cv_id: cvB }),
        service.updateApplication(USER, second.id, { cv_id: cvA }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    await moves;

    expect([await applicationCount(cvA), await applicationCount(cvB)]).toEqual([
      1, 1,
    ]);
    const rows = await prisma.cvApplication.findMany({
      where: { id: { in: [first.id, second.id] } },
      select: { id: true, cv_metadata_id: true },
    });
    expect(
      Object.fromEntries(rows.map((r) => [r.id, r.cv_metadata_id])),
    ).toEqual({ [first.id]: cvB, [second.id]: cvA });
  });
});
