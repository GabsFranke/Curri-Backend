import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import {
  DEFAULT_PHOTO_FOCUS,
  UserPhotoService,
  framePhoto,
  normalizePhoto,
  oneAtATime,
  photoPlacement,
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

  it('shrinks a 3000x2000 input to a long edge of 1600', async () => {
    const input = await solid(3000, 2000).jpeg().toBuffer();

    const meta = await sharp(await normalizePhoto(input)).metadata();

    expect(meta.width).toBe(1600);
    expect(meta.height).toBe(1067);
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

  it('comes out at most 400 KB for a noisy 3000x2000 photo', async () => {
    const out = await normalizePhoto(await noisyJpeg(3000, 2000));

    expect(out.length).toBeLessThanOrEqual(400 * 1024);
    expect((await sharp(out).metadata()).width).toBe(1600);
  });

  it('lowers the quality as far as 55 for pure noise, which still does not fit', async () => {
    const input = await sharp(randomBytes(2000 * 2000 * 3), {
      raw: { width: 2000, height: 2000, channels: 3 },
    })
      .png()
      .toBuffer();
    const atFirstQuality = await sharp(input)
      .resize({ width: 1600, height: 1600, fit: 'inside' })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    expect(atFirstQuality.length).toBeGreaterThan(400 * 1024);

    const out = await normalizePhoto(input);

    const atLastQuality = await sharp(input)
      .resize({ width: 1600, height: 1600, fit: 'inside' })
      .jpeg({ quality: 55, mozjpeg: true })
      .toBuffer();
    expect((await sharp(out).metadata()).width).toBe(1600);
    expect(out.length).toBe(atLastQuality.length);
  });
});

describe('photoPlacement', () => {
  const place = (w: number, h: number, x: number, y: number, zoom: number) =>
    photoPlacement(w, h, { x, y, zoom });

  it('covers the canvas at zoom 1 and centres a 600 by 800 photo', () => {
    const r = place(600, 800, 0.5, 0.5, 1);

    expect(r.width).toBeCloseTo(640, 2);
    expect(r.height).toBeCloseTo(853.33, 2);
    expect(r.left).toBeCloseTo(0, 2);
    expect(r.top).toBeCloseTo(-26.67, 2);
  });

  it('clamps the top edge to the canvas', () => {
    expect(place(600, 800, 0.5, 0, 1).top).toBeCloseTo(0, 2);
    expect(place(600, 800, 0.5, 1, 1).top).toBeCloseTo(-53.33, 2);
  });

  it('keeps the whole photo inside, centred, at zoom 0.5', () => {
    const r = place(600, 800, 0.5, 0.5, 0.5);

    expect(r.width).toBeCloseTo(320, 2);
    expect(r.height).toBeCloseTo(426.67, 2);
    expect(r.left).toBeCloseTo(160, 2);
    expect(r.top).toBeCloseTo(186.67, 2);
  });

  it('cannot drag a zoomed-out photo outside the canvas', () => {
    expect(place(600, 800, 0, 0.5, 0.5).left).toBeCloseTo(320, 2);
    expect(place(600, 800, 1, 0.5, 0.5).left).toBeCloseTo(0, 2);
    expect(place(600, 800, 0.5, 0, 0.5).top).toBeCloseTo(373.33, 2);
    expect(place(600, 800, 0.5, 1, 0.5).top).toBeCloseTo(0, 2);
  });

  it('places a landscape photo and clamps it to the canvas', () => {
    const centre = place(1600, 1000, 0.5, 0.5, 1);
    expect(centre.width).toBeCloseTo(1280, 2);
    expect(centre.height).toBeCloseTo(800, 2);
    expect(centre.left).toBeCloseTo(-320, 2);
    expect(centre.top).toBeCloseTo(0, 2);
    expect(place(1600, 1000, 0.25, 0.5, 1).left).toBeCloseTo(0, 2);
    expect(place(1600, 1000, 0, 0.5, 1).left).toBeCloseTo(0, 2);
    expect(place(1600, 1000, 1, 0.5, 1).left).toBeCloseTo(-640, 2);
  });

  it('covers one axis and keeps the other whole when only one is underfilled', () => {
    const r = place(1600, 1000, 0.5, 0.5, 0.5);

    expect(r.width).toBeCloseTo(640, 2);
    expect(r.height).toBeCloseTo(400, 2);
    expect(r.left).toBeCloseTo(0, 2);
    expect(r.top).toBeCloseTo(200, 2);
  });
});

describe('framePhoto', () => {
  /** 400x300: red top left, green top right, blue bottom left, yellow bottom right. */
  let quadrants: Buffer;
  beforeAll(async () => {
    const block = (color: string) => solid(200, 150, color).png().toBuffer();
    quadrants = await solid(400, 300, '#ffffff')
      .composite([
        { input: await block('#ff0000'), left: 0, top: 0 },
        { input: await block('#00ff00'), left: 200, top: 0 },
        { input: await block('#0000ff'), left: 0, top: 150 },
        { input: await block('#ffff00'), left: 200, top: 150 },
      ])
      .jpeg({ quality: 95 })
      .toBuffer();
  });

  const pixels = async (jpeg: Buffer) => {
    const { data, info } = await sharp(jpeg)
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => {
      const i = (y * info.width + x) * 3;
      return [data[i], data[i + 1], data[i + 2]];
    };
    return { width: info.width, height: info.height, at };
  };

  it('is exactly 640 by 800 for any photo and zoom', async () => {
    const tall = await solid(300, 900).jpeg().toBuffer();
    for (const photo of [quadrants, tall]) {
      for (const zoom of [0.4, 0.5, 1, 3]) {
        const out = await sharp(
          await framePhoto(photo, { x: 0.3, y: 0.7, zoom }),
        ).metadata();
        expect([out.width, out.height]).toEqual([640, 800]);
      }
    }
  });

  it('shows the left of a landscape photo when the focus is at its left', async () => {
    const out = await pixels(
      await framePhoto(quadrants, { x: 0.25, y: 0.25, zoom: 1 }),
    );

    // Covers 240 of the 400 photo px: red on top, blue below, green in the last 40
    expect(out.at(5, 5)[0]).toBeGreaterThan(200);
    expect(out.at(5, 5)[1]).toBeLessThan(60);
    expect(out.at(5, 794)[2]).toBeGreaterThan(200);
    expect(out.at(634, 5)[1]).toBeGreaterThan(200);
    expect(out.at(634, 5)[0]).toBeLessThan(60);
  });

  it('shows the yellow quadrant for a focus in it', async () => {
    const out = await pixels(
      await framePhoto(quadrants, { x: 1, y: 1, zoom: 1 }),
    );

    const [r, g, b] = out.at(500, 700);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeLessThan(60);
  });

  it('is at most 180 KB for pure noise, without metadata', async () => {
    const noise = await sharp(randomBytes(1600 * 1200 * 3), {
      raw: { width: 1600, height: 1200, channels: 3 },
    })
      .jpeg({ quality: 95 })
      .withExif({ IFD0: { Copyright: 'someone' } })
      .toBuffer();

    for (const zoom of [1, 0.5]) {
      const out = await framePhoto(noise, { x: 0.5, y: 0.5, zoom });
      const meta = await sharp(out).metadata();

      expect(out.length).toBeLessThanOrEqual(180 * 1024);
      expect([meta.width, meta.height]).toEqual([640, 800]);
      expect(meta.exif).toBeUndefined();
    }
  });

  it('zoomed out keeps the photo whole in the middle and fills the gaps with a blurred copy', async () => {
    // Red 600x800 photo with a blue square at its centre
    const photo = await solid(600, 800, '#ff0000')
      .composite([
        {
          input: await solid(200, 200, '#0000ff').png().toBuffer(),
          left: 200,
          top: 300,
        },
      ])
      .jpeg({ quality: 95 })
      .toBuffer();

    const out = await pixels(
      await framePhoto(photo, { x: 0.5, y: 0.5, zoom: 0.5 }),
    );

    const [r, , b] = out.at(320, 400);
    expect(b).toBeGreaterThan(200);
    expect(r).toBeLessThan(60);
    // The sharp photo, left of the square
    expect(out.at(180, 220)[0]).toBeGreaterThan(200);
    for (const [x, y] of [
      [2, 2],
      [637, 2],
      [2, 797],
      [637, 797],
    ]) {
      const [cr, cg, cb] = out.at(x, y);
      expect(cr).toBeGreaterThan(150);
      expect(cg).toBeLessThan(100);
      expect(cb).toBeLessThan(120);
    }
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
    initialFocus: unknown = null,
  ) => {
    let storedKey = initialKey;
    let storedFocus: unknown = initialFocus;
    const prisma = {
      appUser: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            photo_storage_key: storedKey,
            photo_focus: storedFocus,
          }),
        ),
        update: jest.fn(
          ({
            data,
          }: {
            data: { photo_storage_key?: string | null; photo_focus?: unknown };
          }) => {
            if (data.photo_storage_key !== undefined) {
              storedKey = data.photo_storage_key;
            }
            if (data.photo_focus !== undefined) storedFocus = data.photo_focus;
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
      read: jest.fn(() => Promise.resolve(jpeg)),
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

  /** What storage returns: a 100x100 photo, red on the left half, blue on the right. */
  let jpeg: Buffer;
  beforeAll(async () => {
    jpeg = await solid(100, 100, '#ff0000')
      .composite([
        {
          input: await solid(50, 100, '#0000ff').png().toBuffer(),
          left: 50,
          top: 0,
        },
      ])
      .jpeg({ quality: 95 })
      .toBuffer();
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
        data: {
          photo_storage_key: second.photo_storage_key,
          photo_focus: Prisma.DbNull,
        },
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
        data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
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
    const decode = (uri: string) =>
      Buffer.from(uri.slice('data:image/jpeg;base64,'.length), 'base64');
    /** Pixels near the left and right edge, on the middle row. */
    const sides = async (uri: string) => {
      const { data, info } = await sharp(decode(uri))
        .raw()
        .toBuffer({ resolveWithObject: true });
      const at = (x: number) => {
        const i = (Math.floor(info.height / 2) * info.width + x) * 3;
        return [data[i], data[i + 1], data[i + 2]];
      };
      return { width: info.width, left: at(1), right: at(info.width - 2) };
    };

    it('is null without a photo and selects the key and the focus', async () => {
      const { service, prisma, storage } = setup(null);

      await expect(service.dataUriFor(USER)).resolves.toBeNull();
      expect(prisma.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        select: { photo_storage_key: true, photo_focus: true },
      });
      expect(storage.read).not.toHaveBeenCalled();
    });

    it('frames with the default focus when none is stored', async () => {
      const { service } = setup(`${KEY_PREFIX}a.jpg`);

      const uri = await service.dataUriFor(USER);

      expect(uri).toMatch(/^data:image\/jpeg;base64,/);
      const meta = await sharp(decode(uri as string)).metadata();
      expect([meta.width, meta.height]).toEqual([640, 800]);
    });

    it('frames with the stored focus', async () => {
      const { service } = setup(`${KEY_PREFIX}a.jpg`, [], {
        x: 0.25,
        y: 0.5,
        zoom: 2,
      });

      const { width, left, right } = await sides(
        (await service.dataUriFor(USER)) as string,
      );

      // The canvas shows photo px 5 to 45 of 100: red only
      expect(width).toBe(640);
      expect(left[0]).toBeGreaterThan(200);
      expect(right[0]).toBeGreaterThan(200);
      expect(right[2]).toBeLessThan(60);
    });

    it('falls back to the default for a stored focus that is not one', async () => {
      const { service } = setup(`${KEY_PREFIX}a.jpg`, [], { x: 'left' });

      const uri = await service.dataUriFor(USER);

      const meta = await sharp(decode(uri as string)).metadata();
      expect([meta.width, meta.height]).toEqual([640, 800]);
    });

    it('reads storage once per key and frames once per focus', async () => {
      const { service, storage } = setup(`${KEY_PREFIX}a.jpg`);

      const first = await service.dataUriFor(USER);
      const second = await service.dataUriFor(USER);
      await service.setFocus(USER, { x: 0.7, y: 0.5, zoom: 2 });
      const reframed = await service.dataUriFor(USER);

      expect(second).toBe(first);
      expect(reframed).not.toBe(first);
      expect(storage.read).toHaveBeenCalledTimes(1);
    });

    it('reads again for a new key', async () => {
      const { service, storage } = setup(`${KEY_PREFIX}a.jpg`);
      await service.dataUriFor(USER);
      await service.upload(USER, jpeg);

      await service.dataUriFor(USER);

      expect(storage.read).toHaveBeenCalledTimes(2);
    });

    it('evicts the oldest entry past 64 entries', async () => {
      const { service, prisma, storage } = setup();
      const pointAt = (key: string) =>
        prisma.appUser.findUnique.mockResolvedValue({
          photo_storage_key: key,
          photo_focus: null,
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

  describe('photoFor', () => {
    it('is all null without a photo', async () => {
      const { service } = setup(null);

      await expect(service.photoFor(USER)).resolves.toEqual({
        photo: null,
        original: null,
        focus: null,
      });
    });

    it('returns the crop, the stored file whole and the default focus', async () => {
      const { service } = setup(`${KEY_PREFIX}a.jpg`);

      const result = await service.photoFor(USER);

      expect(result.original).toBe(
        `data:image/jpeg;base64,${jpeg.toString('base64')}`,
      );
      expect(result.photo).toMatch(/^data:image\/jpeg;base64,/);
      expect(result.photo).not.toBe(result.original);
      expect(result.focus).toEqual(DEFAULT_PHOTO_FOCUS);
    });

    it('returns the stored focus', async () => {
      const focus = { x: 0.3, y: 0.6, zoom: 1.5 };
      const { service } = setup(`${KEY_PREFIX}a.jpg`, [], focus);

      expect((await service.photoFor(USER)).focus).toEqual(focus);
    });
  });

  describe('setFocus', () => {
    const focus = { x: 0.3, y: 0.6, zoom: 1.5 };

    it('saves the focus, then clears the renders', async () => {
      const { service, prisma, storage } = setup(`${KEY_PREFIX}a.jpg`);

      await service.setFocus(USER, focus);

      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        data: { photo_focus: focus },
      });
      expect(prisma.appUser.update.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.cvMetadata.updateMany.mock.invocationCallOrder[0],
      );
      expect(storage.delete).toHaveBeenCalledWith(THUMB_PATH);
      expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
    });

    it('refuses with no photo, and changes nothing', async () => {
      const { service, prisma, storage } = setup(null);

      const error = await service
        .setFocus(USER, focus)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(
        'There is no photo to frame',
      );
      expect(prisma.appUser.update).not.toHaveBeenCalled();
      expect(prisma.cvMetadata.updateMany).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('fails when a clear fails, and leaves the files in place', async () => {
      const { service, prisma, storage } = setup(`${KEY_PREFIX}a.jpg`);
      prisma.cvMetadata.updateMany.mockRejectedValue(new Error('db down'));

      await expect(service.setFocus(USER, focus)).rejects.toThrow('db down');
      expect(storage.delete).not.toHaveBeenCalled();
    });
  });

  describe('a new photo starts from the default framing', () => {
    it('upload resets the stored focus', async () => {
      const { service } = setup(`${KEY_PREFIX}a.jpg`, [], {
        x: 0.2,
        y: 0.2,
        zoom: 3,
      });

      await service.upload(USER, jpeg);

      expect((await service.photoFor(USER)).focus).toEqual(DEFAULT_PHOTO_FOCUS);
    });

    it('remove resets the stored focus', async () => {
      const { service, prisma } = setup(`${KEY_PREFIX}a.jpg`, [], {
        x: 0.2,
        y: 0.2,
        zoom: 3,
      });

      await service.remove(USER);

      expect(prisma.appUser.update).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
      });
    });
  });
});
