/**
 * Real-database checks of `POST /cvs/bulk` (CvBulkService) and the CV
 * facet backfill: ownership, archive then restore, restore of a CV
 * archived before status_before_archive existed, favorite and tags keeping
 * updated_at, the 30-tag cap, a CV deleted mid-request, delete removing the
 * row and keeping its applications without a CV, the seniority and role
 * backfills keeping updated_at (the role taken from the posting the CV
 * holds, a pasted description's key, the CV's own user only), the
 * backfill's advisory lock, and a download keeping updated_at.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   CV_BULK_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/cv --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * The bulk checks write rows of two users made for the run, deleted with
 * everything under them at the end. The backfills read every CV, not only
 * this file's, so their checks run in a transaction that is rolled back.
 */
import { randomUUID } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { CvStatus, Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import type { StorageService } from '../storage/storage.service.interface';
import { CvBulkService } from './cv-bulk.service';
import { saveCvThumbnailKey } from './cv-thumbnail.store';
import { jobContentHash } from '../jobs/shared/postings/content-hash.util';
import {
  CV_FACET_BACKFILL_LOCK_KEY,
  CvFacetBackfillService,
} from './cv-facet-backfill.service';
import { CvService } from './cv.service';
import type { BulkCvActionDto } from './dto/cv.dto';

jest.setTimeout(120_000);

const DB_URL = process.env.CV_BULK_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set CV_BULK_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const USER = `auth0|cv-bulk-test-${RUN}`;
const OTHER = `auth0|cv-bulk-test-other-${RUN}`;
const UPDATED_AT = new Date('2026-01-01T00:00:00.000Z');

/** Thrown at the end of a backfill check's transaction to roll it back. */
class Rollback extends Error {}

describe('CV bulk actions on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  } as unknown as LoggerService;
  const storage = { delete: jest.fn(() => Promise.resolve()) };
  const asService = prisma as unknown as PrismaService;
  const cvService = new CvService(
    asService,
    storage as unknown as StorageService,
    {} as never,
    {} as never,
    {} as never,
    logger,
    {} as never,
    {} as never,
    { cancelPendingGeneration: jest.fn() } as never,
    { releaseFile: jest.fn() } as never,
  );
  const bulk = new CvBulkService(asService, cvService, logger);
  let templateId = '';

  /** A CV of `user` with `updated_at` fixed at {@link UPDATED_AT}. */
  const createCv = async (
    data: Partial<Prisma.CvMetadataUncheckedCreateInput> = {},
    user = USER,
  ): Promise<string> => {
    const cv = await prisma.cvMetadata.create({
      data: {
        auth0_user_id: user,
        template_id: templateId,
        status: CvStatus.DRAFT,
        updated_at: UPDATED_AT,
        ...data,
      },
    });
    return cv.id;
  };

  const read = (id: string) =>
    prisma.cvMetadata.findUniqueOrThrow({
      where: { id },
      select: {
        status: true,
        status_before_archive: true,
        is_favorite: true,
        tags: true,
        updated_at: true,
      },
    });

  const apply = async (dto: BulkCvActionDto) => {
    const result = await bulk.applyBulkAction(USER, dto);
    if (!result.success) {
      throw result.error;
    }
    return result.data;
  };

  beforeAll(async () => {
    await prisma.appUser.createMany({
      data: [
        { auth0_user_id: USER, email: `cv-bulk-${RUN}@example.test` },
        { auth0_user_id: OTHER, email: `cv-bulk-other-${RUN}@example.test` },
      ],
    });
    templateId = (
      await prisma.template.create({ data: { name: `cv-bulk-test-${RUN}` } })
    ).id;
  });

  afterAll(async () => {
    // CVs and their applications go with their user.
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [USER, OTHER] } },
    });
    await prisma.template.deleteMany({ where: { id: templateId } });
    const [{ left }] = await prisma.$queryRaw<Array<{ left: number }>>`
      SELECT count(*)::int AS left FROM "user_content"."cv_metadata"
      WHERE auth0_user_id IN (${USER}, ${OTHER})
    `;
    await prisma.$disconnect();
    expect(left).toBe(0);
  });

  it("fails another user's CV as not_found and leaves it alone", async () => {
    const own = await createCv();
    const foreign = await createCv({}, OTHER);

    const result = await apply({ action: 'favorite', ids: [foreign, own] });

    expect(result).toEqual({
      succeeded: [own],
      failed: [{ id: foreign, reason: 'not_found' }],
    });
    expect(await read(own)).toMatchObject({ is_favorite: true });
    expect(await read(foreign)).toMatchObject({
      is_favorite: false,
      updated_at: UPDATED_AT,
    });
  });

  it('archives and restores to the previous status, keeping updated_at', async () => {
    const finalized = await createCv({ status: CvStatus.FINALIZED });
    const ready = await createCv({ status: CvStatus.PREVIEW_READY });

    expect(await apply({ action: 'archive', ids: [finalized, ready] })).toEqual(
      { succeeded: [finalized, ready], failed: [] },
    );
    expect(await read(finalized)).toEqual(
      expect.objectContaining({
        status: CvStatus.ARCHIVED,
        status_before_archive: CvStatus.FINALIZED,
        updated_at: UPDATED_AT,
      }),
    );

    // Archiving again is a no-op that keeps the status to restore.
    expect(await apply({ action: 'archive', ids: [finalized] })).toEqual({
      succeeded: [finalized],
      failed: [],
    });
    expect(await read(finalized)).toMatchObject({
      status_before_archive: CvStatus.FINALIZED,
    });

    expect(await apply({ action: 'restore', ids: [finalized, ready] })).toEqual(
      { succeeded: [finalized, ready], failed: [] },
    );
    expect(await read(finalized)).toEqual(
      expect.objectContaining({
        status: CvStatus.FINALIZED,
        status_before_archive: null,
        updated_at: UPDATED_AT,
      }),
    );
    expect(await read(ready)).toMatchObject({
      status: CvStatus.PREVIEW_READY,
    });

    // Restoring a CV that is not archived is a no-op.
    expect(await apply({ action: 'restore', ids: [ready] })).toEqual({
      succeeded: [ready],
      failed: [],
    });
    expect(await read(ready)).toMatchObject({
      status: CvStatus.PREVIEW_READY,
    });
  });

  it('restores a CV archived by POST /cvs/:id/archive to its previous status', async () => {
    const id = await createCv({ status: CvStatus.FINALIZED });

    const archived = await cvService.updateCvStatus(
      USER,
      id,
      CvStatus.ARCHIVED,
    );
    expect(archived.success).toBe(true);
    // The single route keeps updated_at as the bulk one does, so an open
    // editor is not locked out by an archive
    expect((await read(id)).updated_at).toEqual(UPDATED_AT);
    await apply({ action: 'restore', ids: [id] });

    expect(await read(id)).toMatchObject({
      status: CvStatus.FINALIZED,
      status_before_archive: null,
    });
  });

  it('keeps updated_at when PUT /cvs/:id changes only the favorite flag', async () => {
    const id = await createCv();

    const result = await cvService.updateCvMetadata(USER, id, {
      is_favorite: true,
    });

    expect(result.success).toBe(true);
    expect(await read(id)).toMatchObject({
      is_favorite: true,
      updated_at: UPDATED_AT,
    });
  });

  it('restores a CV archived before status_before_archive existed to DRAFT', async () => {
    const id = await createCv({ status: CvStatus.ARCHIVED });

    await apply({ action: 'restore', ids: [id] });

    expect(await read(id)).toEqual(
      expect.objectContaining({
        status: CvStatus.DRAFT,
        status_before_archive: null,
        updated_at: UPDATED_AT,
      }),
    );
  });

  it('favorites, unfavorites, adds and removes tags, keeping updated_at', async () => {
    const tagged = await createCv({ tags: ['remote', 'backend'] });
    const untagged = await createCv({ tags: [] });
    const ids = [tagged, untagged];

    await apply({ action: 'favorite', ids });
    expect(await read(tagged)).toMatchObject({
      is_favorite: true,
      updated_at: UPDATED_AT,
    });
    await apply({ action: 'unfavorite', ids });
    expect(await read(untagged)).toMatchObject({
      is_favorite: false,
      updated_at: UPDATED_AT,
    });

    expect(
      await apply({ action: 'add_tags', ids, tags: ['senior', 'backend'] }),
    ).toEqual({ succeeded: ids, failed: [] });
    expect(await read(tagged)).toMatchObject({
      tags: ['remote', 'backend', 'senior'],
      updated_at: UPDATED_AT,
    });
    expect(await read(untagged)).toMatchObject({
      tags: ['senior', 'backend'],
    });

    expect(
      await apply({ action: 'remove_tags', ids, tags: ['backend', 'nope'] }),
    ).toEqual({ succeeded: ids, failed: [] });
    expect(await read(tagged)).toMatchObject({
      tags: ['remote', 'senior'],
      updated_at: UPDATED_AT,
    });
    expect(await read(untagged)).toMatchObject({ tags: ['senior'] });
  });

  it('caps a CV at 30 tags with tag_limit, a no-op passing at any count', async () => {
    const tags = (count: number) =>
      Array.from({ length: count }, (_v, i) => `t${i}`);
    const fits = await createCv({ tags: tags(29) });
    const over = await createCv({ tags: tags(29) });
    const above = await createCv({ tags: tags(31) });
    const nullTags = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "user_content"."cv_metadata"
        (id, auth0_user_id, template_id, status, tags, created_at, updated_at)
      VALUES (${randomUUID()}, ${USER}, ${templateId}, 'DRAFT', NULL, now(),
              ${UPDATED_AT})
      RETURNING id
    `;
    const legacy = nullTags[0].id;

    expect(
      await apply({
        action: 'add_tags',
        ids: [fits, above, legacy],
        tags: ['t0', 'new'],
      }),
    ).toEqual({
      succeeded: [fits, legacy],
      failed: [{ id: above, reason: 'tag_limit' }],
    });
    expect((await read(fits)).tags).toHaveLength(30);
    expect(await read(legacy)).toMatchObject({ tags: ['t0', 'new'] });

    expect(
      await apply({ action: 'add_tags', ids: [over], tags: ['a', 'b'] }),
    ).toEqual({ succeeded: [], failed: [{ id: over, reason: 'tag_limit' }] });
    expect(await read(over)).toMatchObject({
      tags: tags(29),
      updated_at: UPDATED_AT,
    });

    // Nothing new to add: a no-op, even above the cap.
    expect(
      await apply({ action: 'add_tags', ids: [above], tags: ['t3'] }),
    ).toEqual({ succeeded: [above], failed: [] });
  });

  it('fails a CV deleted after the ownership query as not_found', async () => {
    const kept = await createCv({ tags: ['a'] });
    const gone = randomUUID();
    // The ownership query still finds `gone`, as if it was deleted just after.
    const racing = new CvBulkService(
      {
        cvMetadata: {
          findMany: () => Promise.resolve([{ id: kept }, { id: gone }]),
        },
        $queryRaw: (...args: Parameters<typeof prisma.$queryRaw>) =>
          prisma.$queryRaw(...args),
      } as unknown as PrismaService,
      cvService,
      logger,
    );

    for (const dto of [
      { action: 'archive', ids: [kept, gone] },
      { action: 'restore', ids: [kept, gone] },
      { action: 'favorite', ids: [kept, gone] },
      { action: 'add_tags', ids: [kept, gone], tags: ['b'] },
      { action: 'remove_tags', ids: [kept, gone], tags: ['a'] },
    ] as BulkCvActionDto[]) {
      const result = await racing.applyBulkAction(USER, dto);
      expect(result).toEqual({
        success: true,
        data: {
          succeeded: [kept],
          failed: [{ id: gone, reason: 'not_found' }],
        },
      });
    }
    expect(await read(kept)).toMatchObject({
      status: CvStatus.DRAFT,
      is_favorite: true,
      tags: ['b'],
      updated_at: UPDATED_AT,
    });
  });

  it('deletes the CV and its stored files, and keeps its applications without a CV', async () => {
    storage.delete.mockClear();
    const id = await createCv({ pdf_storage_location_key: `cvs/${RUN}.pdf` });
    const kept = await createCv();
    await prisma.cvApplication.createMany({
      data: [1, 2].map((n) => ({
        auth0_user_id: USER,
        cv_metadata_id: id,
        company_name: `Acme ${n}`,
        application_date: new Date(),
      })),
    });
    const foreign = await createCv({}, OTHER);

    const result = await apply({ action: 'delete', ids: [id, foreign] });

    expect(result).toEqual({
      succeeded: [id],
      failed: [{ id: foreign, reason: 'not_found' }],
    });
    expect(await prisma.cvMetadata.findUnique({ where: { id } })).toBeNull();
    expect(
      await prisma.cvApplication.findMany({
        where: {
          auth0_user_id: USER,
          company_name: { in: ['Acme 1', 'Acme 2'] },
        },
        select: { cv_metadata_id: true },
      }),
    ).toEqual([{ cv_metadata_id: null }, { cv_metadata_id: null }]);
    expect(storage.delete).toHaveBeenCalledWith(`cvs/${RUN}.pdf`);
    expect(
      await prisma.cvMetadata.findUnique({ where: { id: foreign } }),
    ).not.toBeNull();
    expect(
      await prisma.cvMetadata.findUnique({ where: { id: kept } }),
    ).not.toBeNull();
  });

  /**
   * Runs `check` in a transaction that is rolled back: the backfills read
   * every CV of the database, not only this file's.
   */
  const inRollback = async (
    check: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> => {
    const outcome = prisma.$transaction(
      async (tx) => {
        await check(tx);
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
  };

  it('backfills seniority from the job title, keeping updated_at', async () => {
    await inRollback(async (tx) => {
      const insert = (jobTitle: string | null, seniority: string | null) =>
        tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "user_content"."cv_metadata"
            (id, auth0_user_id, template_id, status, job_title, seniority,
             created_at, updated_at)
          VALUES (${randomUUID()}, ${USER}, ${templateId}, 'DRAFT',
                  ${jobTitle}, ${seniority}, now(), ${UPDATED_AT})
          RETURNING id
        `;
      const [[senior], [blank], [none], [kept]] = await Promise.all([
        insert('Senior Backend Engineer', null),
        insert('   ', null),
        insert(null, null),
        insert('Junior Developer', 'lead'),
      ]);

      const service = new CvFacetBackfillService(
        tx as unknown as PrismaService,
        logger,
      );
      expect(await service.backfillSeniority()).toBeGreaterThanOrEqual(1);

      const rows = await tx.cvMetadata.findMany({
        where: { id: { in: [senior.id, blank.id, none.id, kept.id] } },
        select: { id: true, seniority: true, updated_at: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(senior.id)).toMatchObject({
        seniority: 'senior',
        updated_at: UPDATED_AT,
      });
      expect(byId.get(blank.id)?.seniority).toBeNull();
      expect(byId.get(none.id)?.seniority).toBeNull();
      expect(byId.get(kept.id)?.seniority).toBe('lead');

      // The check at the next startup: nothing left.
      expect(await service.backfillSeniority()).toBe(0);
    });
  });

  it('backfills the role of a Tailor CV from the posting it holds, keeping updated_at', async () => {
    await inRollback(async (tx) => {
      const posting = (n: string, title: string, company: string) =>
        tx.jobPosting.create({
          data: {
            source: `cv-bulk-test-${RUN}`,
            external_id: n,
            title,
            company,
            description: `Description ${n}`,
            content_hash: `hash-${RUN}-${n}`,
            search_words: [],
          },
        });
      const cv = (jobTitle: string, company: string, role: string | null) =>
        tx.cvMetadata
          .create({
            data: {
              auth0_user_id: USER,
              template_id: templateId,
              status: CvStatus.DRAFT,
              job_title: jobTitle,
              company_name: company,
              role_category: role,
              updated_at: UPDATED_AT,
            },
          })
          .then((row) => row.id);
      const state = (
        user: string,
        postingId: string,
        cvId: string,
        updatedAt: Date,
        customDescription: string | null = null,
      ) => tx.$executeRaw`
        INSERT INTO "user_content"."user_job_states"
          (id, auth0_user_id, posting_id, tailored_cv_id, custom_description,
           created_at, updated_at)
        VALUES (${randomUUID()}, ${user}, ${postingId}, ${cvId},
                ${customDescription}, now(), ${updatedAt})
      `;
      const cache = (jobHash: string, role: string) =>
        tx.jobRequirementsCache.create({
          data: {
            job_hash: jobHash,
            must_have_skills: [],
            nice_to_have_skills: [],
            seniority_level: 'mid',
            role_category: role,
            model_used: 'test',
          },
        });
      const older = new Date('2026-02-01T00:00:00.000Z');
      const newer = new Date('2026-03-01T00:00:00.000Z');

      // Tailored from `held` (title cleaned as the tailor writes it), then a
      // newer state points at it too: the CV holds `held`, which wins.
      const held = await posting('held', '  Senior   iOS Engineer ', 'Acme');
      const other = await posting('other', 'Data Engineer', 'Globex');
      const twoStates = await cv('Senior iOS Engineer', 'Acme', null);
      await state(USER, held.id, twoStates, older);
      await state(USER, other.id, twoStates, newer);
      await cache(held.content_hash, 'Mobile');
      await cache(other.content_hash, 'data');

      // A pasted description keys the extraction, not the posting hash.
      const pastedPosting = await posting('pasted', 'Backend Dev', 'Initech');
      const pasted = 'The full description the user pasted, with details.';
      const pastedCv = await cv('Backend Dev', 'Initech', null);
      await state(USER, pastedPosting.id, pastedCv, older, pasted);
      await cache(
        jobContentHash({
          title: pastedPosting.title,
          company: pastedPosting.company,
          description: pasted,
        }),
        'backend',
      );
      await cache(pastedPosting.content_hash, 'qa');

      // Another user's state never names a CV's role; a set role is kept.
      const foreignPosting = await posting(
        'foreign',
        'Security Eng',
        'Umbrella',
      );
      const foreignCv = await cv('Security Eng', 'Umbrella', null);
      await state(OTHER, foreignPosting.id, foreignCv, newer);
      await cache(foreignPosting.content_hash, 'security');
      const setCv = await cv('Data Engineer', 'Globex', 'design');
      const setPosting = await posting('set', 'Data Engineer', 'Globex');
      await state(USER, setPosting.id, setCv, newer);
      await cache(setPosting.content_hash, 'data');

      const service = new CvFacetBackfillService(
        tx as unknown as PrismaService,
        logger,
      );
      expect(await service.backfillRoles()).toBe(2);

      const rows = await tx.cvMetadata.findMany({
        where: { id: { in: [twoStates, pastedCv, foreignCv, setCv] } },
        select: { id: true, role_category: true, updated_at: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(twoStates)).toEqual({
        id: twoStates,
        role_category: 'mobile',
        updated_at: UPDATED_AT,
      });
      expect(byId.get(pastedCv)).toEqual({
        id: pastedCv,
        role_category: 'backend',
        updated_at: UPDATED_AT,
      });
      expect(byId.get(foreignCv)?.role_category).toBeNull();
      expect(byId.get(setCv)?.role_category).toBe('design');

      // The check at the next startup writes nothing more.
      expect(await service.backfillRoles()).toBe(0);
    });
  });

  it('runs the backfill on one instance at a time, under its advisory lock', async () => {
    const service = new CvFacetBackfillService(asService, logger);
    const seniority = jest
      .spyOn(service, 'backfillSeniority')
      .mockResolvedValue(0);
    const roles = jest.spyOn(service, 'backfillRoles').mockResolvedValue(0);

    // Another instance holds the lock while this one starts.
    await prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(${CV_FACET_BACKFILL_LOCK_KEY}::bigint) AS locked
      `;
      expect(locked).toBe(true);
      await service.backfill();
    });
    expect(seniority).not.toHaveBeenCalled();
    expect(roles).not.toHaveBeenCalled();

    // Released with that transaction: the next start runs both passes.
    await service.backfill();
    expect(seniority).toHaveBeenCalledTimes(1);
    expect(roles).toHaveBeenCalledTimes(1);
  });

  it("saves a CV's thumbnail key over the key it read, without touching updated_at", async () => {
    const OLD = 'https://example.test/thumbnails/u/cvs/cv-old.jpg';
    const NEW = 'https://example.test/thumbnails/u/cvs/cv-new.webp';
    const id = await createCv({ thumbnail_storage_location_key: OLD });
    const none = await createCv();

    // Another user's CV, and a missing one.
    expect(await saveCvThumbnailKey(asService, OTHER, id, NEW, OLD)).toBe(
      'missing',
    );
    expect(
      await saveCvThumbnailKey(asService, USER, randomUUID(), NEW, OLD),
    ).toBe('missing');
    // Saved over the key read; a CV with none takes a null previous key.
    expect(await saveCvThumbnailKey(asService, USER, id, NEW, OLD)).toBe(
      'saved',
    );
    expect(await saveCvThumbnailKey(asService, USER, none, NEW, null)).toBe(
      'saved',
    );
    // A render that read the old key after another one saved: superseded, nothing written.
    expect(
      await saveCvThumbnailKey(
        asService,
        USER,
        id,
        'https://example.test/late.webp',
        OLD,
      ),
    ).toBe('superseded');

    const rows = await prisma.cvMetadata.findMany({
      where: { id: { in: [id, none] } },
      select: {
        thumbnail_storage_location_key: true,
        updated_at: true,
      },
    });
    expect(rows).toEqual([
      { thumbnail_storage_location_key: NEW, updated_at: UPDATED_AT },
      { thumbnail_storage_location_key: NEW, updated_at: UPDATED_AT },
    ]);
  });

  it('records a download without touching updated_at, for the CV owner only', async () => {
    const id = await createCv();

    const result = await cvService.trackDownload(USER, id);
    expect(result.success).toBe(true);

    const row = await prisma.cvMetadata.findUniqueOrThrow({
      where: { id },
      select: { last_downloaded_at: true, updated_at: true },
    });
    expect(row.updated_at).toEqual(UPDATED_AT);
    expect(row.last_downloaded_at).toBeInstanceOf(Date);
    expect(
      Math.abs(Date.now() - (row.last_downloaded_at as Date).getTime()),
    ).toBeLessThan(60_000);

    // Another user's CV is not found and stays untouched.
    const other = await createCv({}, OTHER);
    const denied = await cvService.trackDownload(USER, other);
    expect(denied.success).toBe(false);
    if (!denied.success) {
      expect(denied.error).toBeInstanceOf(NotFoundException);
    }
    const untouched = await prisma.cvMetadata.findUniqueOrThrow({
      where: { id: other },
      select: { last_downloaded_at: true, updated_at: true },
    });
    expect(untouched).toEqual({
      last_downloaded_at: null,
      updated_at: UPDATED_AT,
    });
  });
});
