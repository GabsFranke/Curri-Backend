import { BadRequestException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import {
  UserPhotoService,
  normalizePhoto,
  oneAtATime,
  withPhoto,
} from './user-photo.service';

const solid = (width: number, height: number, background = '#3366aa') =>
  sharp({ create: { width, height, channels: 3, background } });

/** A smooth gradient with mild noise: a photograph's worth of detail. */
async function noisyJpeg(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  const noise = randomBytes(raw.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      raw[i] = ((x / width) * 200 + (noise[i] % 24)) & 255;
      raw[i + 1] = ((y / height) * 200 + (noise[i + 1] % 24)) & 255;
      raw[i + 2] = 120 + (noise[i + 2] % 24);
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer();
}

describe('normalizePhoto', () => {
  it('drops EXIF (with GPS), XMP and ICC', async () => {
    const input = await solid(300, 200)
      .jpeg()
      .withExif({
        IFD0: { Copyright: 'someone' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' },
      })
      .withIccProfile('p3')
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><a/></x:xmpmeta>')
      .toBuffer();
    const before = await sharp(input).metadata();
    expect(before.exif).toBeDefined();
    expect(before.icc).toBeDefined();
    expect(before.xmp).toBeDefined();

    const meta = await sharp(await normalizePhoto(input)).metadata();

    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.icc).toBeUndefined();
  });

  it('shrinks a 3000x2000 input to a long edge of 800', async () => {
    const input = await solid(3000, 2000).jpeg().toBuffer();

    const meta = await sharp(await normalizePhoto(input)).metadata();

    expect(meta.width).toBe(800);
    expect(meta.height).toBe(533);
  });

  it('does not enlarge a small image', async () => {
    const input = await solid(120, 90).png().toBuffer();

    const meta = await sharp(await normalizePhoto(input)).metadata();

    expect([meta.width, meta.height]).toEqual([120, 90]);
  });

  it('applies EXIF orientation 6 (a quarter turn) before dropping it', async () => {
    const input = await solid(300, 200)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(input).metadata()).orientation).toBe(6);

    const out = await normalizePhoto(input);
    const meta = await sharp(out).metadata();

    expect([meta.width, meta.height]).toEqual([200, 300]);
    expect(meta.orientation === undefined || meta.orientation === 1).toBe(true);
  });

  it('flattens a PNG with alpha onto white', async () => {
    const input = await sharp({
      create: {
        width: 40,
        height: 40,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();

    const { data, info } = await sharp(await normalizePhoto(input))
      .raw()
      .toBuffer({ resolveWithObject: true });

    expect(info.channels).toBe(3);
    expect(data[0]).toBeGreaterThanOrEqual(250);
    expect(data[1]).toBeGreaterThanOrEqual(250);
    expect(data[2]).toBeGreaterThanOrEqual(250);
  });

  it('accepts a WebP', async () => {
    const input = await solid(64, 64).webp().toBuffer();

    const meta = await sharp(await normalizePhoto(input)).metadata();

    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(64);
  });

  it.each([
    ['text bytes', () => Promise.resolve(Buffer.from('not an image at all'))],
    ['a GIF', () => solid(20, 20).gif().toBuffer()],
    [
      'an SVG',
      () =>
        Promise.resolve(
          Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
          ),
        ),
    ],
  ])('refuses %s with a 400', async (_name, make) => {
    const error = await normalizePhoto(await make()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).message).toBe(
      'The photo must be a JPEG, PNG or WebP image',
    );
  });

  it('comes out at most 180 KB for a noisy 3000x2000 photo', async () => {
    const out = await normalizePhoto(await noisyJpeg(3000, 2000));

    expect(out.length).toBeLessThanOrEqual(180 * 1024);
    expect((await sharp(out).metadata()).width).toBe(800);
  });

  it('lowers the quality until pure noise fits', async () => {
    const input = await sharp(randomBytes(2000 * 2000 * 3), {
      raw: { width: 2000, height: 2000, channels: 3 },
    })
      .png()
      .toBuffer();
    const atFirstQuality = await sharp(input)
      .resize({ width: 800, height: 800, fit: 'inside' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    expect(atFirstQuality.length).toBeGreaterThan(180 * 1024);

    const out = await normalizePhoto(input);

    expect((await sharp(out).metadata()).width).toBe(800);
    expect(out.length).toBeLessThanOrEqual(180 * 1024);
  });
});

describe('withPhoto', () => {
  it('overwrites an existing photo and keeps the other fields', () => {
    const result = withPhoto(
      { about_me: { full_name: 'Ann', photo: 'data:evil' }, summary: 's' },
      'data:image/jpeg;base64,AAAA',
    );

    expect(result).toEqual({
      about_me: { full_name: 'Ann', photo: 'data:image/jpeg;base64,AAAA' },
      summary: 's',
    });
  });

  it('uses the placeholder when there is no photo', () => {
    const result = withPhoto({ about_me: { full_name: 'Ann' } }, null);

    expect((result.about_me as { photo: string }).photo).toBe(
      PLACEHOLDER_PHOTO,
    );
  });

  it('does not mutate its input', () => {
    const about = { full_name: 'Ann', photo: 'x' };
    const data = { about_me: about };

    const result = withPhoto(data, 'y');

    expect(result).not.toBe(data);
    expect(about).toEqual({ full_name: 'Ann', photo: 'x' });
    expect(data.about_me).toBe(about);
  });

  it.each([
    ['missing', {}],
    ['null', { about_me: null }],
    ['a string', { about_me: 'text' }],
    ['an array', { about_me: ['a'] }],
  ])('handles an about_me that is %s', (_name, data) => {
    expect(withPhoto(data, 'p').about_me).toEqual({ photo: 'p' });
  });
});

describe('oneAtATime', () => {
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { open, opened };
  };

  it('does not start a task before the one ahead of it has finished', async () => {
    const events: string[] = [];
    const first = gate();
    const a = oneAtATime(async () => {
      events.push('a start');
      await first.opened;
      events.push('a end');
    });
    const b = oneAtATime(() => {
      events.push('b start');
      return Promise.resolve();
    });

    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(['a start']);
    first.open();
    await Promise.all([a, b]);

    expect(events).toEqual(['a start', 'a end', 'b start']);
  });

  it('keeps going after a failed task, and rejects only that task', async () => {
    const failed = oneAtATime(() => Promise.reject(new Error('boom')));
    const next = oneAtATime(() => Promise.resolve('fine'));

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('fine');
  });

  it('runs normalizePhoto calls in turn: a refused image does not stop the next', async () => {
    const good = await solid(100, 100).jpeg().toBuffer();

    const results = await Promise.allSettled([
      normalizePhoto(Buffer.from('nope')),
      normalizePhoto(good),
      normalizePhoto(good),
    ]);

    expect(results[0].status).toBe('rejected');
    expect((results[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      BadRequestException,
    );
    expect(results[1].status).toBe('fulfilled');
    expect(results[2].status).toBe('fulfilled');
  });
});

describe('UserPhotoService', () => {
  const USER = 'auth0|user1';
  const KEY_PREFIX = 'users/auth0_user1/photos/';
  const THUMB_URL =
    'https://files/thumbnails/auth0_user1/cvs/cv-cv1-abc123.webp';
  const THUMB_PATH = 'thumbnails/auth0_user1/cvs/cv-cv1-abc123.webp';
  const PDF_PATH = 'users/auth0_user1/cvs/cv_May_2026.pdf';
  const UPDATED_AT = new Date('2026-01-02T03:04:05.000Z');

  /** A CV row as `clearRenders` selects it. */
  const cvRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'cv1',
    status: 'PREVIEW_READY',
    status_before_archive: null,
    updated_at: UPDATED_AT,
    thumbnail_storage_location_key: THUMB_URL,
    pdf_storage_location_key: PDF_PATH,
    ...overrides,
  });

  const setup = (
    initialKey: string | null = null,
    cvs: Array<Record<string, unknown>> = [cvRow()],
  ) => {
    let storedKey = initialKey;
    const prisma = {
      appUser: {
        findUnique: jest.fn(() =>
          Promise.resolve({ photo_storage_key: storedKey }),
        ),
        update: jest.fn(
          ({ data }: { data: { photo_storage_key: string | null } }) => {
            storedKey = data.photo_storage_key;
            return Promise.resolve({});
          },
        ),
      },
      cvMetadata: {
        findMany: jest.fn(() => Promise.resolve(cvs)),
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
    };
    const storage = {
      upload: jest.fn((_b: Buffer, key: string) =>
        Promise.resolve({ path: `elsewhere/${key}`, url: 'https://x' }),
      ),
      delete: jest.fn(() => Promise.resolve()),
      read: jest.fn(() => Promise.resolve(Buffer.from([1, 2, 3]))),
      getPathFromUrl: jest.fn((url: string) =>
        url.replace('https://files/', ''),
      ),
    };
    const logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    const service = new UserPhotoService(
      prisma as never,
      storage as never,
      logger as never,
    );
    return { service, prisma, storage, logger };
  };

  let jpeg: Buffer;
  beforeAll(async () => {
    jpeg = await solid(100, 100).jpeg().toBuffer();
  });

  describe('upload', () => {
    it('stores a JPEG under a new key each time and saves our key, not the storage path', async () => {
      const { service, prisma, storage } = setup();

      const first = await service.upload(USER, jpeg);
      const second = await service.upload(USER, jpeg);

      expect(first.photo_storage_key).toMatch(
        /^users\/auth0_user1\/photos\/[0-9a-f-]{36}\.jpg$/,
      );
      expect(second.photo_storage_key).not.toBe(first.photo_storage_key);
      expect(storage.upload).toHaveBeenCalledWith(
        expect.any(Buffer),
        first.photo_storage_key,
        'image/jpeg',
      );
      expect(prisma.appUser.update).toHaveBeenLastCalledWith({
        where: { auth0_user_id: USER },
        data: { photo_storage_key: second.photo_storage_key },
      });
    });

    it('saves the new key, clears the renders, then deletes the previous photo file', async () => {
      const previous = `${KEY_PREFIX}old.jpg`;
      const { service, prisma, storage } = setup(previous, []);

      const { photo_storage_key } = await service.upload(USER, jpeg);

      expect(storage.delete).toHaveBeenCalledTimes(1);
      expect(storage.delete).toHaveBeenCalledWith(previous);
      expect(storage.delete).not.toHaveBeenCalledWith(photo_storage_key);
      expect(prisma.appUser.update.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.cvMetadata.findMany.mock.invocationCallOrder[0],
      );
      expect(
        prisma.cvMetadata.findMany.mock.invocationCallOrder[0],
      ).toBeLessThan(storage.delete.mock.invocationCallOrder[0]);
    });

    it('survives a failed delete of the previous file with a warning', async () => {
      const { service, storage, logger } = setup(`${KEY_PREFIX}old.jpg`, []);
      storage.delete.mockRejectedValue(new Error('gone'));

      await expect(service.upload(USER, jpeg)).resolves.toEqual({
        photo_storage_key: expect.any(String),
      });
      expect(logger.warn).toHaveBeenCalled();
    });

    it('stores nothing for a file that is not an image', async () => {
      const { service, storage, prisma } = setup();

      await expect(
        service.upload(USER, Buffer.from('nope')),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(storage.upload).not.toHaveBeenCalled();
      expect(prisma.appUser.update).not.toHaveBeenCalled();
      expect(prisma.cvMetadata.updateMany).not.toHaveBeenCalled();
    });

    it('clears the renders of the CVs on photo templates only', async () => {
      const { service, prisma, storage } = setup();

      await service.upload(USER, jpeg);

      expect(prisma.cvMetadata.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, template: { has_photo_spot: true } },
        select: {
          id: true,
          status: true,
          status_before_archive: true,
          updated_at: true,
          thumbnail_storage_location_key: true,
          pdf_storage_location_key: true,
        },
      });
      expect(prisma.cvMetadata.updateMany).toHaveBeenCalledWith({
        where: { id: 'cv1', auth0_user_id: USER },
        data: {
          thumbnail_storage_location_key: null,
          pdf_storage_location_key: null,
          updated_at: UPDATED_AT,
        },
      });
      expect(storage.delete).toHaveBeenCalledWith(THUMB_PATH);
      expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
    });

    it('touches no CV when none is on a photo template', async () => {
      const { service, prisma, storage } = setup(null, []);

      await service.upload(USER, jpeg);

      expect(prisma.cvMetadata.updateMany).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('fails when a clear fails, so the user can retry', async () => {
      const { service, prisma, storage } = setup();
      prisma.cvMetadata.updateMany.mockRejectedValue(new Error('db down'));

      await expect(service.upload(USER, jpeg)).rejects.toThrow('db down');
      expect(storage.delete).not.toHaveBeenCalledWith(PDF_PATH);
    });
  });

  describe('remove', () => {
    it('clears the key first, then the renders, then deletes the file', async () => {
      const key = `${KEY_PREFIX}a.jpg`;
      const { service, prisma, storage } = setup(key);

      await service.remove(USER);

      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        data: { photo_storage_key: null },
      });
      expect(storage.delete).toHaveBeenCalledWith(key);
      expect(prisma.appUser.update.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.cvMetadata.updateMany.mock.invocationCallOrder[0],
      );
      expect(
        prisma.cvMetadata.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(storage.delete.mock.invocationCallOrder[0]);
      expect(storage.delete).toHaveBeenCalledWith(THUMB_PATH);
      expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
    });

    it('still clears the renders without a photo, so a retry after a failure finishes the job', async () => {
      const { service, prisma, storage } = setup(null);

      await service.remove(USER);

      expect(prisma.appUser.update).not.toHaveBeenCalled();
      expect(prisma.cvMetadata.updateMany).toHaveBeenCalledTimes(1);
      expect(storage.delete.mock.calls).toEqual([[THUMB_PATH], [PDF_PATH]]);
    });

    it('survives a failed file delete with a warning', async () => {
      const { service, storage, logger } = setup(`${KEY_PREFIX}a.jpg`);
      storage.delete.mockRejectedValue(new Error('gone'));

      await expect(service.remove(USER)).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
      expect(storage.delete).toHaveBeenCalledTimes(3);
    });

    it('fails when a clear fails, and leaves the files in place', async () => {
      const { service, prisma, storage } = setup(`${KEY_PREFIX}a.jpg`);
      prisma.cvMetadata.updateMany.mockRejectedValue(new Error('db down'));

      await expect(service.remove(USER)).rejects.toThrow('db down');
      expect(storage.delete).not.toHaveBeenCalled();
    });
  });

  describe('clearRenders (through remove)', () => {
    const cleared = async (row: Record<string, unknown>) => {
      const { service, prisma } = setup(null, [cvRow(row)]);
      await service.remove(USER);
      return (
        prisma.cvMetadata.updateMany.mock.calls[0] as unknown as [
          { data: Record<string, unknown> },
        ]
      )[0].data;
    };

    it('sends a finalized CV back to draft, as any change to it does', async () => {
      expect(await cleared({ status: 'FINALIZED' })).toMatchObject({
        status: 'DRAFT',
      });
    });

    it.each(['DRAFT', 'PREVIEW_READY', 'ARCHIVED', 'ERROR'])(
      'leaves the status %s as it is',
      async (status) => {
        expect(await cleared({ status })).not.toHaveProperty('status');
      },
    );

    it('turns a finalized status_before_archive into draft and keeps the CV archived', async () => {
      const data = await cleared({
        status: 'ARCHIVED',
        status_before_archive: 'FINALIZED',
      });

      expect(data).toMatchObject({ status_before_archive: 'DRAFT' });
      expect(data).not.toHaveProperty('status');
    });

    it('leaves any other status_before_archive as it is', async () => {
      const data = await cleared({
        status: 'ARCHIVED',
        status_before_archive: 'PREVIEW_READY',
      });

      expect(data).not.toHaveProperty('status_before_archive');
    });

    it('passes updated_at unchanged, so the CV does not move in the list', async () => {
      const data = await cleared({});

      expect(data.updated_at).toBe(UPDATED_AT);
    });

    it('deletes only the files a CV has, and only its own thumbnail', async () => {
      const { service, storage, logger } = setup(null, [
        cvRow({
          thumbnail_storage_location_key: 'https://files/users/other/x.jpg',
          pdf_storage_location_key: null,
        }),
      ]);

      await service.remove(USER);

      expect(storage.delete).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('not one of its thumbnail files'),
      );
    });

    it('warns, and goes on, when the thumbnail key cannot be turned into a path', async () => {
      const { service, storage, logger } = setup();
      storage.getPathFromUrl.mockImplementation(() => {
        throw new Error('bad url');
      });

      await service.remove(USER);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('bad url'),
      );
      expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
    });
  });

  describe('dataUriFor', () => {
    it('is null without a photo and selects only the key', async () => {
      const { service, prisma, storage } = setup(null);

      await expect(service.dataUriFor(USER)).resolves.toBeNull();
      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        select: { photo_storage_key: true },
      });
      expect(storage.read).not.toHaveBeenCalled();
    });

    it('returns a JPEG data URI and reads storage once for the same key', async () => {
      const { service, storage } = setup(`${KEY_PREFIX}a.jpg`);

      const first = await service.dataUriFor(USER);
      const second = await service.dataUriFor(USER);

      expect(first).toBe('data:image/jpeg;base64,AQID');
      expect(second).toBe(first);
      expect(storage.read).toHaveBeenCalledTimes(1);
    });

    it('reads again for a new key', async () => {
      const { service, storage } = setup(`${KEY_PREFIX}a.jpg`);
      await service.dataUriFor(USER);
      await service.upload(USER, jpeg);

      await service.dataUriFor(USER);

      expect(storage.read).toHaveBeenCalledTimes(2);
    });

    it('evicts the oldest entry past 64 keys', async () => {
      const { service, prisma, storage } = setup();
      const pointAt = (key: string) =>
        prisma.appUser.findUnique.mockResolvedValue({
          photo_storage_key: key,
        });
      for (let i = 0; i < 65; i++) {
        pointAt(`${KEY_PREFIX}${i}.jpg`);
        await service.dataUriFor(USER);
      }
      expect(storage.read).toHaveBeenCalledTimes(65);

      pointAt(`${KEY_PREFIX}64.jpg`);
      await service.dataUriFor(USER);
      expect(storage.read).toHaveBeenCalledTimes(65);

      pointAt(`${KEY_PREFIX}0.jpg`);
      await service.dataUriFor(USER);
      expect(storage.read).toHaveBeenCalledTimes(66);
    });

    it('throws when the read fails and caches nothing', async () => {
      const { service, storage } = setup(`${KEY_PREFIX}a.jpg`);
      storage.read.mockRejectedValueOnce(new Error('storage down'));

      await expect(service.dataUriFor(USER)).rejects.toThrow('storage down');
      await expect(service.dataUriFor(USER)).resolves.toContain('base64');
    });
  });
});
