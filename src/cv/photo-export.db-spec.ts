/**
 * Real-database checks of a PDF export that overlaps a photo change, driving
 * the real CvService and UserPhotoService over Postgres with an in-memory
 * storage and no Chrome (the PDF step is a stub that runs a photo change
 * while "rendering"): the profile photo replaced during the render leaves no
 * dangling key, a CV photo uploaded during the render is kept, a CV's own
 * photo replaced or reframed during the render does not end FINALIZED with
 * the old photo's PDF, and an edit saved during the render stops the export.
 * Also checked on the real database: the photo writes keep updated_at, a
 * profile change keeps a follower's PDF and status, and removing the photo
 * everywhere clears the PDF of a CV on a template with no photo spot.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   PHOTO_EXPORT_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/cv --testRegex='photo-export\.db-spec\.ts$' --coverage=false --runInBand
 *
 * The rows are of a user and a template made for the run, deleted at the end.
 */
import { randomUUID } from 'crypto';
import { ConflictException } from '@nestjs/common';
import { CvStatus, Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import type { StorageService } from '../storage/storage.service.interface';
import { CvService } from './cv.service';
import { HandlebarsService } from './handlebars.service';
import { UserPhotoService } from './user-photo.service';

jest.setTimeout(120_000);

const DB_URL = process.env.PHOTO_EXPORT_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set PHOTO_EXPORT_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const USER = `auth0|photo-export-test-${RUN}`;
const UPDATED_AT = new Date('2026-01-01T00:00:00.000Z');
const WITH_SPOT = '<img src="{{about_me.photo}}"><p>{{about_me.full_name}}</p>';
const NO_SPOT = '<p>{{about_me.full_name}}</p>';

describe('A PDF export that overlaps a photo change, on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const logger = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;

  const files = new Map<string, Buffer>();
  const storage = {
    upload: jest.fn((buffer: Buffer, key: string) => {
      files.set(key, buffer);
      return Promise.resolve({ path: key, url: `https://files/${key}` });
    }),
    read: jest.fn((key: string) => {
      const file = files.get(key);
      return file ? Promise.resolve(file) : Promise.reject(new Error(key));
    }),
    delete: jest.fn((key: string) => {
      files.delete(key);
      return Promise.resolve();
    }),
    getPathFromUrl: (url: string) => url.replace('https://files/', ''),
  };

  /** What the next "render" does while the PDF is being made. */
  let duringRender: (() => Promise<void>) | undefined;
  /** What runs after the page is compiled with the photo, before the CV is written first (the pin). */
  let beforePin: (() => Promise<void>) | undefined;
  const pdf = {
    generatePdf: jest.fn(async () => {
      await duringRender?.();
      return Buffer.from('%PDF');
    }),
  };
  /** What the next thumbnail "render" does while it is being made. */
  let duringThumbnail: (() => Promise<void>) | undefined;
  const thumbnails = {
    generateThumbnail: jest.fn(async () => {
      await duringThumbnail?.();
      return Buffer.from('webp');
    }),
  };
  let layout = WITH_SPOT;
  const templates = {
    assertCanUseTemplate: jest.fn(() => Promise.resolve()),
    composeTemplate: jest.fn(() =>
      Promise.resolve({ html: layout, css: '', variables: {} }),
    ),
    getBaseCss: jest.fn(() => Promise.resolve('')),
  };
  const handlebars = new HandlebarsService();

  const asService = prisma as unknown as PrismaService;
  // The service's first write to a CV waits for `beforePin`
  const slowed = new Proxy(prisma, {
    get(target, prop) {
      if (prop !== 'cvMetadata') return Reflect.get(target, prop) as unknown;
      return new Proxy(target.cvMetadata, {
        get(delegate, method) {
          const member = Reflect.get(delegate, method) as unknown;
          if (method !== 'updateMany') return member;
          return async (args: never) => {
            const hook = beforePin;
            beforePin = undefined;
            await hook?.();
            return delegate.updateMany(args);
          };
        },
      });
    },
  }) as unknown as PrismaService;
  const photos = new UserPhotoService(
    asService,
    storage as unknown as StorageService,
    logger,
  );
  const cvService = new CvService(
    slowed,
    storage as unknown as StorageService,
    pdf as never,
    templates as never,
    { isValidStyleVariables: () => true } as never,
    logger,
    handlebars,
    thumbnails as never,
    { scheduleCvThumbnailGeneration: jest.fn() } as never,
    photos,
  );

  // Hooks into the photo lock, for the copies of a photo key
  let beforeLock: (() => Promise<void>) | undefined;
  let beforeCreate: (() => Promise<void>) | undefined;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const realLock = UserPhotoService.prototype.withPhotoLock;
  const gated = (tx: Prisma.TransactionClient) =>
    new Proxy(tx, {
      get(target, prop) {
        const member = Reflect.get(target, prop) as unknown;
        if (prop !== 'cvMetadata') return member;
        return new Proxy(target.cvMetadata, {
          get(delegate, method) {
            const call = Reflect.get(delegate, method) as unknown;
            if (method !== 'create') return call;
            return async (args: never) => {
              const hook = beforeCreate;
              beforeCreate = undefined;
              await hook?.();
              return delegate.create(args);
            };
          },
        });
      },
    });
  const hookedLock = async <T>(
    userId: string,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> => {
    const hook = beforeLock;
    beforeLock = undefined;
    await hook?.();
    return (await realLock.call(
      photos,
      userId,
      (tx: Prisma.TransactionClient) => write(gated(tx)),
    )) as T;
  };
  jest.spyOn(photos, 'withPhotoLock').mockImplementation(hookedLock);

  let spotTemplateId = '';
  let plainTemplateId = '';
  let jpegA: Buffer;
  let jpegB: Buffer;

  const createCv = async (
    data: {
      photo?: string | null;
      status?: CvStatus;
      pdf?: string | null;
      template?: string;
    } = {},
  ): Promise<string> =>
    (
      await prisma.cvMetadata.create({
        data: {
          auth0_user_id: USER,
          template_id: data.template ?? spotTemplateId,
          status: data.status ?? CvStatus.DRAFT,
          preview_content: { about_me: { full_name: 'Ann' } },
          photo_storage_key: data.photo ?? null,
          pdf_storage_location_key: data.pdf ?? null,
          updated_at: UPDATED_AT,
        },
      })
    ).id;

  const read = (id: string) =>
    prisma.cvMetadata.findUniqueOrThrow({ where: { id } });
  const profileKey = async () =>
    (
      await prisma.appUser.findUniqueOrThrow({
        where: { auth0_user_id: USER },
        select: { photo_storage_key: true },
      })
    ).photo_storage_key;
  const pdfFiles = () =>
    [...files.keys()].filter((key) => key.endsWith('.pdf'));
  const exportPdf = (cvId: string) => cvService.generateAndStorePdf(USER, cvId);

  const picture = (color: string) =>
    sharp({
      create: { width: 120, height: 150, channels: 3, background: color },
    })
      .jpeg()
      .toBuffer();

  beforeAll(async () => {
    jpegA = await picture('#aa3333');
    jpegB = await picture('#3333aa');
    await prisma.appUser.create({
      data: { auth0_user_id: USER, email: `photo-export-${RUN}@example.test` },
    });
    spotTemplateId = (
      await prisma.template.create({
        data: { name: `photo-export-spot-${RUN}`, has_photo_spot: true },
      })
    ).id;
    plainTemplateId = (
      await prisma.template.create({
        data: { name: `photo-export-plain-${RUN}`, has_photo_spot: false },
      })
    ).id;
  });

  beforeEach(async () => {
    duringRender = undefined;
    beforePin = undefined;
    beforeLock = undefined;
    beforeCreate = undefined;
    duringThumbnail = undefined;
    layout = WITH_SPOT;
    files.clear();
    jest.clearAllMocks();
    await prisma.cvMetadata.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.appUser.update({
      where: { auth0_user_id: USER },
      data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
    });
  });

  afterAll(async () => {
    await prisma.appUser.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.template.deleteMany({
      where: { id: { in: [spotTemplateId, plainTemplateId] } },
    });
    const [{ left }] = await prisma.$queryRaw<Array<{ left: number }>>`
      SELECT count(*)::int AS left FROM "user_content"."cv_metadata"
      WHERE auth0_user_id = ${USER}
    `;
    await prisma.$disconnect();
    expect(left).toBe(0);
  });

  const conflictOf = (result: Awaited<ReturnType<typeof exportPdf>>) => {
    expect(result.success).toBe(false);
    if (result.success) throw new Error('expected a conflict');
    expect(result.error).toBeInstanceOf(ConflictException);
    expect(result.error.getResponse()).toMatchObject({
      code: 'CV_CHANGED_DURING_EXPORT',
    });
  };

  describe('the profile photo replaced during the render', () => {
    it('leaves no dangling key: the CV holds the file the PDF printed, and the export finishes', async () => {
      const first = await photos.upload(USER, jpegA);
      const cvId = await createCv();
      let pinnedUpdatedAt: Date | undefined;
      duringRender = async () => {
        pinnedUpdatedAt = (await read(cvId)).updated_at;
        await photos.upload(USER, jpegB);
      };

      const result = await exportPdf(cvId);

      expect(result.success).toBe(true);
      expect(pinnedUpdatedAt).toEqual(UPDATED_AT);
      const row = await read(cvId);
      expect(row.photo_storage_key).toBe(first.photo_storage_key);
      expect(row.status).toBe(CvStatus.FINALIZED);
      expect(files.has(first.photo_storage_key)).toBe(true);
      await expect(photos.dataUriFor(USER, cvId)).resolves.toMatch(
        /^data:image\/jpeg/,
      );
      expect(await profileKey()).not.toBe(first.photo_storage_key);
    });

    it('between the compile and the pin: a retryable conflict, no key written, and a retry prints the new photo', async () => {
      const first = await photos.upload(USER, jpegA);
      const cvId = await createCv();
      beforePin = async () => {
        await photos.upload(USER, jpegB);
      };

      const result = await exportPdf(cvId);

      conflictOf(result);
      const row = await read(cvId);
      expect(row.photo_storage_key).toBeNull();
      expect(row.status).toBe(CvStatus.DRAFT);
      expect(files.has(first.photo_storage_key)).toBe(false);
      expect(pdfFiles()).toEqual([]);
      expect(pdf.generatePdf).not.toHaveBeenCalled();

      const retry = await exportPdf(cvId);
      expect(retry.success).toBe(true);
      expect((await read(cvId)).photo_storage_key).toBe(await profileKey());
    });
  });

  describe('a CV photo uploaded during the render', () => {
    it('is kept: the CV is not finalized, its photo and file stay, and the PDF is removed', async () => {
      await photos.upload(USER, jpegA);
      const cvId = await createCv();
      let uploaded = '';
      duringRender = async () => {
        uploaded = (await photos.uploadForCv(USER, cvId, jpegB))
          .photo_storage_key;
      };

      const result = await exportPdf(cvId);

      conflictOf(result);
      const row = await read(cvId);
      expect(row.photo_storage_key).toBe(uploaded);
      expect(files.has(uploaded)).toBe(true);
      expect(row.status).not.toBe(CvStatus.FINALIZED);
      expect(row.pdf_storage_location_key).toBeNull();
      expect(pdfFiles()).toEqual([]);
    });
  });

  describe("a CV's own photo changed during the render", () => {
    it.each([
      ['replaced', (cvId: string) => photos.uploadForCv(USER, cvId, jpegB)],
      [
        'reframed',
        (cvId: string) =>
          photos.setFocusForCv(USER, cvId, { x: 0.3, y: 0.6, zoom: 1.4 }),
      ],
      ['removed', (cvId: string) => photos.removeForCv(USER, cvId)],
    ])(
      "does not end FINALIZED with the old photo's PDF when it is %s",
      async (_name, change) => {
        const own = (await photos.uploadForCv(USER, await createCv(), jpegA))
          .photo_storage_key;
        const cvId = (
          await prisma.cvMetadata.findFirstOrThrow({
            where: { auth0_user_id: USER, photo_storage_key: own },
          })
        ).id;
        duringRender = async () => {
          await change(cvId);
        };

        const result = await exportPdf(cvId);

        conflictOf(result);
        const row = await read(cvId);
        expect(row.status).not.toBe(CvStatus.FINALIZED);
        expect(row.pdf_storage_location_key).toBeNull();
        expect(pdfFiles()).toEqual([]);
      },
    );
  });

  it('stops the export when an edit is saved during the render, and removes its PDF', async () => {
    await photos.upload(USER, jpegA);
    const cvId = await createCv();
    duringRender = async () => {
      await prisma.cvMetadata.update({
        where: { id: cvId },
        data: { cv_name: 'Edited meanwhile' },
      });
    };

    conflictOf(await exportPdf(cvId));

    expect((await read(cvId)).status).toBe(CvStatus.DRAFT);
    expect(pdfFiles()).toEqual([]);
  });

  it('finalizes a CV nothing touched, pinned to the profile photo it printed', async () => {
    const { photo_storage_key } = await photos.upload(USER, jpegA);
    const cvId = await createCv();

    const result = await exportPdf(cvId);

    expect(result.success).toBe(true);
    const row = await read(cvId);
    expect(row.status).toBe(CvStatus.FINALIZED);
    expect(row.photo_storage_key).toBe(photo_storage_key);
    expect(files.has(row.pdf_storage_location_key as string)).toBe(true);
    // An export is not an edit: the revision an open editor saves against stays
    expect(row.updated_at).toEqual(UPDATED_AT);
  });

  it('removes the PDF of an export that lost to a photo removal, when an earlier export of the month has the same name', async () => {
    const own = (await photos.uploadForCv(USER, await createCv(), jpegA))
      .photo_storage_key;
    const cvId = (
      await prisma.cvMetadata.findFirstOrThrow({
        where: { auth0_user_id: USER, photo_storage_key: own },
      })
    ).id;
    expect((await exportPdf(cvId)).success).toBe(true);
    expect(pdfFiles()).toHaveLength(1);
    duringRender = async () => {
      await photos.removeForCv(USER, cvId);
    };

    conflictOf(await exportPdf(cvId));

    const row = await read(cvId);
    expect(row.pdf_storage_location_key).toBeNull();
    expect(pdfFiles()).toEqual([]);
  });

  describe('two profile photo uploads at once', () => {
    const photoFiles = () =>
      [...files.keys()].filter((key) => key.includes('/photos/'));

    it('leave one photo file, the one the profile holds', async () => {
      for (let round = 0; round < 10; round++) {
        await photos.upload(USER, jpegA);

        await Promise.all([
          photos.upload(USER, jpegA),
          photos.upload(USER, jpegB),
        ]);

        expect(photoFiles()).toEqual([await profileKey()]);
        files.clear();
      }
    });
  });

  describe('photo changes on the real database', () => {
    it('keep updated_at on the CV: replacing, reframing, removing, and removing everywhere', async () => {
      const cvId = await createCv();
      await photos.uploadForCv(USER, cvId, jpegA);
      expect((await read(cvId)).updated_at).toEqual(UPDATED_AT);
      await photos.setFocusForCv(USER, cvId, { x: 0.4, y: 0.4, zoom: 1.2 });
      expect((await read(cvId)).updated_at).toEqual(UPDATED_AT);
      await photos.removeForCv(USER, cvId);
      expect((await read(cvId)).updated_at).toEqual(UPDATED_AT);
      await photos.uploadForCv(USER, cvId, jpegB);
      await photos.remove(USER, true);
      const row = await read(cvId);
      expect(row.photo_storage_key).toBeNull();
      expect(row.updated_at).toEqual(UPDATED_AT);
    });

    it('a profile change clears only the thumbnail of a follower: its PDF and status stay', async () => {
      await photos.upload(USER, jpegA);
      const pdfKey = `users/x/cvs/follower-${RUN}.pdf`;
      files.set(pdfKey, Buffer.from('%PDF'));
      const cvId = await createCv({ status: CvStatus.FINALIZED, pdf: pdfKey });
      await prisma.cvMetadata.update({
        where: { id: cvId },
        data: {
          thumbnail_storage_location_key: `https://files/thumbnails/${USER.replace('|', '_')}/cvs/cv-${cvId}-abc123.webp`,
          updated_at: UPDATED_AT,
        },
      });

      await photos.upload(USER, jpegB);

      const row = await read(cvId);
      expect(row.thumbnail_storage_location_key).toBeNull();
      expect(row.status).toBe(CvStatus.FINALIZED);
      expect(row.pdf_storage_location_key).toBe(pdfKey);
      expect(files.has(pdfKey)).toBe(true);
      expect(row.updated_at).toEqual(UPDATED_AT);
    });

    it('removing the photo everywhere clears the PDF of a CV on a template with no photo spot', async () => {
      const own = await photos.uploadForCv(USER, await createCv(), jpegA);
      const pdfKey = `users/x/cvs/plain-${RUN}.pdf`;
      files.set(pdfKey, Buffer.from('%PDF'));
      const plain = await createCv({
        template: plainTemplateId,
        status: CvStatus.FINALIZED,
        pdf: pdfKey,
        photo: own.photo_storage_key,
      });
      const untouched = await createCv({
        template: plainTemplateId,
        status: CvStatus.FINALIZED,
        pdf: `users/x/cvs/other-${RUN}.pdf`,
      });

      await photos.remove(USER, true);

      const row = await read(plain);
      expect(row.pdf_storage_location_key).toBeNull();
      expect(row.status).toBe(CvStatus.DRAFT);
      expect(files.has(pdfKey)).toBe(false);
      expect((await read(untouched)).status).toBe(CvStatus.FINALIZED);
    });
  });

  it('keeps the template out of the way of the export of a CV with no photo spot', async () => {
    layout = NO_SPOT;
    const cvId = await createCv({ template: plainTemplateId });

    const result = await exportPdf(cvId);

    expect(result.success).toBe(true);
    expect((await read(cvId)).status).toBe(CvStatus.FINALIZED);
  });

  /** A short pause for a blocked call to reach the lock it waits on. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
  const heldFile = (key: string | null) => key !== null && files.has(key);
  const stored = (key: string) => {
    files.set(key, jpegA);
    return key;
  };

  describe('a copy of a photo key and the release of its file', () => {
    const KEY = () => `users/x/photos/${RUN}-${randomUUID()}.jpg`;
    const copyOf = (result: { success: boolean; data?: { id: string } }) =>
      read((result.data as { id: string }).id);
    /** A pause the next copy takes after reading the key, before creating its row. */
    const pauseBeforeCreate = () => {
      let reached!: () => void;
      const atCreate = new Promise<void>((resolve) => (reached = resolve));
      let resume!: () => void;
      const gate = new Promise<void>((resolve) => (resume = resolve));
      beforeCreate = async () => {
        reached();
        await gate;
      };
      return { atCreate, resume };
    };

    it('a duplicate that read the key before the source dropped it keeps the file for the copy', async () => {
      const key = stored(KEY());
      const cvId = await createCv({ photo: key });
      const { atCreate, resume } = pauseBeforeCreate();

      const duplicate = cvService.duplicateCv(USER, cvId);
      await atCreate;
      const removal = photos.removeForCv(USER, cvId);
      await settle();
      expect(files.has(key)).toBe(true);
      resume();
      const [copied] = await Promise.all([duplicate, removal]);

      const copy = await copyOf(copied);
      expect(copy.photo_storage_key).toBe(key);
      expect(heldFile(copy.photo_storage_key)).toBe(true);
      expect((await read(cvId)).photo_storage_key).toBeNull();
    });

    it('a duplicate whose source dropped the key and released the file first copies no key', async () => {
      const key = stored(KEY());
      const cvId = await createCv({ photo: key });
      beforeLock = () => photos.removeForCv(USER, cvId);

      const copied = await cvService.duplicateCv(USER, cvId);

      expect(files.has(key)).toBe(false);
      expect((await copyOf(copied)).photo_storage_key).toBeNull();
    });

    it('a new CV that read the profile key before it was dropped keeps the file', async () => {
      const profile = await photos.upload(USER, jpegA);
      const { atCreate, resume } = pauseBeforeCreate();

      const draft = cvService.createCvDraft(USER, spotTemplateId, 'New');
      await atCreate;
      const removal = photos.remove(USER);
      await settle();
      expect(files.has(profile.photo_storage_key)).toBe(true);
      resume();
      const [created] = await Promise.all([draft, removal]);

      const row = await copyOf(created);
      expect(row.photo_storage_key).toBe(profile.photo_storage_key);
      expect(heldFile(row.photo_storage_key)).toBe(true);
    });

    it('a new CV whose profile photo was dropped and released first starts with no key', async () => {
      await photos.upload(USER, jpegA);
      beforeLock = () => photos.remove(USER);

      const created = await cvService.createCvDraft(
        USER,
        spotTemplateId,
        'New',
      );

      expect((await copyOf(created)).photo_storage_key).toBeNull();
    });

    it('no CV ends holding a key whose file is gone, over many concurrent duplicates and removals', async () => {
      for (let round = 0; round < 25; round++) {
        const key = stored(KEY());
        const cvId = await createCv({ photo: key });

        await Promise.all([
          cvService.duplicateCv(USER, cvId),
          photos.removeForCv(USER, cvId),
        ]);

        const rows = await prisma.cvMetadata.findMany({
          where: { auth0_user_id: USER, photo_storage_key: { not: null } },
          select: { photo_storage_key: true },
        });
        for (const row of rows) {
          expect(heldFile(row.photo_storage_key)).toBe(true);
        }
        await prisma.cvMetadata.deleteMany({ where: { auth0_user_id: USER } });
        files.clear();
      }
    });
  });

  describe('a thumbnail render under a photo change', () => {
    const render = (cvId: string) => cvService.generateCvThumbnail(USER, cvId);
    const thumbnailOf = async (cvId: string) =>
      (await read(cvId)).thumbnail_storage_location_key;
    const thumbnailFiles = () =>
      [...files.keys()].filter((key) => key.startsWith('thumbnails/'));

    const ownPhotoCv = async () => {
      await photos.upload(USER, jpegA);
      const cvId = await createCv();
      await photos.uploadForCv(USER, cvId, jpegA);
      return cvId;
    };

    it('saves when nothing changed', async () => {
      const cvId = await ownPhotoCv();

      const result = await render(cvId);

      expect(result.success && result.data).toEqual(expect.any(String));
      expect(await thumbnailOf(cvId)).not.toBeNull();
      expect(thumbnailFiles()).toHaveLength(1);
    });

    it.each([
      [
        'the CV photo changes',
        (cvId: string) => photos.uploadForCv(USER, cvId, jpegB),
      ],
      [
        'the CV photo is reframed',
        (cvId: string) =>
          photos.setFocusForCv(USER, cvId, { x: 0.3, y: 0.6, zoom: 1.4 }),
      ],
      [
        'the CV photo is removed',
        (cvId: string) => photos.removeForCv(USER, cvId),
      ],
      [
        'the profile photo changes',
        () => photos.upload(USER, jpegB).then(() => undefined),
      ],
      [
        'the profile photo is reframed',
        () => photos.setFocus(USER, { x: 0.2, y: 0.7, zoom: 1.2 }),
      ],
    ])('drops a render in flight when %s', async (_name, change) => {
      const cvId = await ownPhotoCv();
      duringThumbnail = async () => {
        await change(cvId);
      };

      const result = await render(cvId);

      expect(result.success && result.data).toBeNull();
      expect(await thumbnailOf(cvId)).toBeNull();
      expect(thumbnailFiles()).toEqual([]);
    });

    it('drops a render that began with no thumbnail when the profile photo of a following CV changes', async () => {
      await photos.upload(USER, jpegA);
      const cvId = await createCv();
      duringThumbnail = async () => {
        await photos.upload(USER, jpegB);
      };

      const result = await render(cvId);

      expect(result.success && result.data).toBeNull();
      expect(await thumbnailOf(cvId)).toBeNull();
    });

    it('keeps a render in flight when only an unrelated edit is saved', async () => {
      const cvId = await ownPhotoCv();
      duringThumbnail = async () => {
        await prisma.cvMetadata.update({
          where: { id: cvId },
          data: { cv_name: 'Edited meanwhile' },
        });
      };

      const result = await render(cvId);

      expect(result.success && result.data).toEqual(expect.any(String));
      expect(await thumbnailOf(cvId)).not.toBeNull();
    });
  });

  describe('framing a CV that follows the profile photo', () => {
    it('does not pin a profile photo that was dropped after it was read: a conflict, and no dangling key', async () => {
      const profile = await photos.upload(USER, jpegA);
      const cvId = await createCv();
      const spy = jest
        .spyOn(prisma.appUser, 'findUnique')
        .mockImplementationOnce((async () => {
          // The read sees the photo, and it goes right after
          const user = {
            photo_storage_key: profile.photo_storage_key,
            photo_focus: null,
          };
          await photos.remove(USER);
          return user;
        }) as never);

      await expect(
        photos.setFocusForCv(USER, cvId, { x: 0.3, y: 0.6, zoom: 1.4 }),
      ).rejects.toBeInstanceOf(ConflictException);
      spy.mockRestore();

      expect((await read(cvId)).photo_storage_key).toBeNull();
      expect(files.has(profile.photo_storage_key)).toBe(false);
    });

    it('pins the profile photo while the profile still has it', async () => {
      const profile = await photos.upload(USER, jpegA);
      const cvId = await createCv();

      await photos.setFocusForCv(USER, cvId, { x: 0.3, y: 0.6, zoom: 1.4 });

      expect((await read(cvId)).photo_storage_key).toBe(
        profile.photo_storage_key,
      );
    });
  });

  describe('a photo upload for a CV that answers 409', () => {
    it('leaves no file behind', async () => {
      await photos.upload(USER, jpegA);
      const cvId = await createCv();
      const before = new Set(files.keys());
      // The CV is saved between the read and the write, twice
      const spy = jest
        .spyOn(prisma.cvMetadata, 'updateMany')
        .mockResolvedValue({ count: 0 });

      await expect(
        photos.uploadForCv(USER, cvId, jpegB),
      ).rejects.toBeInstanceOf(ConflictException);
      spy.mockRestore();

      expect(new Set(files.keys())).toEqual(before);
    });
  });
});
