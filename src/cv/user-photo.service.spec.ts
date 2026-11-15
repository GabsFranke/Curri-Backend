import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import {
  UserPhotoService,
  defaultFocusFor,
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
    // Six encodes of a large noise image: slow when the full suite shares the CPU.
  }, 30_000);
});

describe('defaultFocusFor', () => {
  it('holds a 600 by 800 photo where the canvas stays covered: 400 / 853.33', () => {
    const focus = defaultFocusFor(600, 800);

    expect(focus.x).toBe(0.5);
    expect(focus.y).toBeCloseTo(0.46875, 5);
    expect(focus.zoom).toBe(1);
  });

  it('keeps 0.38 for a photo tall enough: 300 by 900 is 1920 px, limit 0.2083', () => {
    expect(defaultFocusFor(300, 900)).toEqual({ x: 0.5, y: 0.38, zoom: 1 });
  });

  it('holds 640 by 1000 at 0.4, the lower limit for 1000 px', () => {
    expect(defaultFocusFor(640, 1000).y).toBeCloseTo(0.4, 5);
  });

  it('centres a photo that is not taller than the canvas', () => {
    expect(defaultFocusFor(100, 100)).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
    expect(defaultFocusFor(1600, 1000)).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
  });

  it('leaves no gap at the top and bottom', () => {
    for (const [w, h] of [
      [600, 800],
      [640, 1000],
      [300, 900],
      [500, 500],
    ]) {
      const r = photoPlacement(w, h, defaultFocusFor(w, h));
      expect(r.top).toBeLessThanOrEqual(1e-9);
      expect(r.top + r.height).toBeGreaterThanOrEqual(800 - 1e-9);
      expect(r.left).toBeLessThanOrEqual(1e-9);
      expect(r.left + r.width).toBeGreaterThanOrEqual(640 - 1e-9);
    }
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

  it('moves sideways at zoom 1 although the photo fits the width: left = 320 - x * 640', () => {
    expect(place(600, 800, 0.2, 0.5, 1).left).toBeCloseTo(192, 2);
    expect(place(600, 800, 0.8, 0.5, 1).left).toBeCloseTo(-192, 2);
    expect(place(600, 800, 0, 0.5, 1).left).toBeCloseTo(320, 2);
    expect(place(600, 800, 1, 0.5, 1).left).toBeCloseTo(-320, 2);
  });

  it('moves up and down freely: top = 400 - y * 853.33', () => {
    expect(place(600, 800, 0.5, 0, 1).top).toBeCloseTo(400, 2);
    expect(place(600, 800, 0.5, 1, 1).top).toBeCloseTo(-453.33, 2);
  });

  it('keeps the whole photo inside, centred, at zoom 0.5', () => {
    const r = place(600, 800, 0.5, 0.5, 0.5);

    expect(r.width).toBeCloseTo(320, 2);
    expect(r.height).toBeCloseTo(426.67, 2);
    expect(r.left).toBeCloseTo(160, 2);
    expect(r.top).toBeCloseTo(186.67, 2);
  });

  it('puts the focus point under the frame centre at any zoom, edges included', () => {
    expect(place(600, 800, 0, 0.5, 0.5).left).toBeCloseTo(320, 2);
    expect(place(600, 800, 1, 0.5, 0.5).left).toBeCloseTo(0, 2);
    expect(place(600, 800, 0.5, 0, 0.5).top).toBeCloseTo(400, 2);
    expect(place(600, 800, 0.5, 1, 0.5).top).toBeCloseTo(-26.67, 2);
  });

  it('places a landscape photo by its focus', () => {
    const centre = place(1600, 1000, 0.5, 0.5, 1);
    expect(centre.width).toBeCloseTo(1280, 2);
    expect(centre.height).toBeCloseTo(800, 2);
    expect(centre.left).toBeCloseTo(-320, 2);
    expect(centre.top).toBeCloseTo(0, 2);
    expect(place(1600, 1000, 0.25, 0.5, 1).left).toBeCloseTo(0, 2);
    expect(place(1600, 1000, 0, 0.5, 1).left).toBeCloseTo(320, 2);
    expect(place(1600, 1000, 1, 0.5, 1).left).toBeCloseTo(-960, 2);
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
      await framePhoto(quadrants, { x: 0.3, y: 0.25, zoom: 1 }),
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

  it('moves a photo that fits the width sideways: left 192 leaves a blurred gap on the left and cuts the right', async () => {
    // 600x800, red left half and blue right half; at zoom 1 it is 640 wide
    const photo = await solid(600, 800, '#ff0000')
      .composite([
        {
          input: await solid(300, 800, '#0000ff').png().toBuffer(),
          left: 300,
          top: 0,
        },
      ])
      .jpeg({ quality: 95 })
      .toBuffer();
    const placed = photoPlacement(600, 800, { x: 0.2, y: 0.5, zoom: 1 });
    expect(placed.left).toBeCloseTo(192, 2);

    const jpeg = await framePhoto(photo, { x: 0.2, y: 0.5, zoom: 1 });
    const out = await pixels(jpeg);

    expect([out.width, out.height]).toEqual([640, 800]);
    // The gap, 0 to 192: the blurred copy of the photo, red on its left
    const [gr, , gb] = out.at(40, 400);
    expect(gr).toBeGreaterThan(200);
    expect(gb).toBeLessThan(60);
    // The photo from 192; its red/blue edge is at 192 + 320 = 512
    expect(out.at(400, 400)[0]).toBeGreaterThan(200);
    expect(out.at(400, 400)[2]).toBeLessThan(60);
    // Blue to the right edge: the photo runs past it and is cut off
    expect(out.at(630, 400)[2]).toBeGreaterThan(200);
    expect(out.at(630, 400)[0]).toBeLessThan(60);
  });

  it('moves a photo down: focus y 0 puts its top edge at row 400', async () => {
    // 600x800, green top half and red bottom half
    const photo = await solid(600, 800, '#ff0000')
      .composite([
        {
          input: await solid(600, 400, '#00ff00').png().toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .jpeg({ quality: 95 })
      .toBuffer();

    const out = await pixels(
      await framePhoto(photo, { x: 0.5, y: 0, zoom: 1 }),
    );

    expect([out.width, out.height]).toEqual([640, 800]);
    // The photo's first 375 rows (green) fill rows 400 to 800
    expect(out.at(320, 700)[1]).toBeGreaterThan(200);
    expect(out.at(320, 700)[0]).toBeLessThan(60);
    expect(out.at(320, 405)[1]).toBeGreaterThan(200);
  });

  it('is exactly 640 by 800 when the photo spills over one side and leaves a gap on the other', async () => {
    const tall = await solid(300, 900).jpeg().toBuffer();
    for (const focus of [
      { x: 0.1, y: 0.9, zoom: 1 },
      { x: 1, y: 0, zoom: 0.4 },
      { x: 0, y: 1, zoom: 3 },
      { x: 0.9, y: 0.05, zoom: 0.7 },
    ]) {
      for (const photo of [quadrants, tall]) {
        const meta = await sharp(await framePhoto(photo, focus)).metadata();
        expect([meta.width, meta.height]).toEqual([640, 800]);
      }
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

  /** A CV row as `clearRenders` and the photo lookups read it. */
  const cvRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'cv1',
    auth0_user_id: USER,
    has_photo_spot: true,
    photo_storage_key: null as string | null,
    photo_focus: null as unknown,
    status: 'PREVIEW_READY',
    status_before_archive: null,
    updated_at: UPDATED_AT,
    thumbnail_storage_location_key: THUMB_URL,
    pdf_storage_location_key: PDF_PATH,
    ...overrides,
  });

  type Where = Record<string, unknown>;
  type Row = ReturnType<typeof cvRow>;

  /** The user and CV tables in memory, answering the queries the service makes. */
  const setup = (
    initialKey: string | null = null,
    cvs: Array<Record<string, unknown>> = [cvRow()],
    initialFocus: unknown = null,
  ) => {
    let storedKey = initialKey;
    let storedFocus: unknown = initialFocus;
    const rows = cvs.map((cv) => ({ ...cvRow(), ...cv })) as Row[];
    const fromData = (value: unknown) =>
      value === Prisma.DbNull ? null : value;
    const matches = (row: Row, where: Where): boolean => {
      if (where.id !== undefined) {
        const id = where.id as string | { in: string[] };
        if (typeof id === 'string' ? row.id !== id : !id.in.includes(row.id)) {
          return false;
        }
      }
      if (
        where.updated_at !== undefined &&
        (where.updated_at as Date).getTime() !== row.updated_at.getTime()
      ) {
        return false;
      }
      if (
        where.OR &&
        !(where.OR as Where[]).some((branch) => matches(row, branch))
      ) {
        return false;
      }
      if (
        where.auth0_user_id !== undefined &&
        row.auth0_user_id !== where.auth0_user_id
      ) {
        return false;
      }
      if (where.template && !row.has_photo_spot) return false;
      if (where.app_user) {
        const user = where.app_user as { photo_storage_key: string };
        if (storedKey !== user.photo_storage_key) return false;
      }
      if ('photo_storage_key' in where) {
        const wanted = where.photo_storage_key;
        const has = row.photo_storage_key !== null;
        if (wanted === null) return !has;
        if (typeof wanted === 'object') return has;
        return row.photo_storage_key === wanted;
      }
      return true;
    };
    let clock = 0;
    const apply = (row: Row, data: Where) => {
      for (const [field, value] of Object.entries(data)) {
        (row as Record<string, unknown>)[field] = fromData(value);
      }
      // Prisma moves @updatedAt unless the write sets it
      if (!('updated_at' in data)) {
        row.updated_at = new Date(UPDATED_AT.getTime() + ++clock * 60_000);
      }
    };
    /** What Prisma throws when an update matches no row. */
    const notFound = () =>
      new Prisma.PrismaClientKnownRequestError('No record found', {
        code: 'P2025',
        clientVersion: 'test',
      });
    const setUser = (data: Where) => {
      if (data.photo_storage_key !== undefined) {
        storedKey = data.photo_storage_key as string | null;
      }
      if (data.photo_focus !== undefined) storedFocus = data.photo_focus;
    };
    const self: { current: unknown } = { current: undefined };
    const prisma = {
      // The photo lock is a transaction on the same fake
      $transaction: jest.fn((write: (tx: unknown) => Promise<unknown>) =>
        write(self.current),
      ),
      $executeRaw: jest.fn(() => Promise.resolve(0)),
      appUser: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            photo_storage_key: storedKey,
            photo_focus: storedFocus,
          }),
        ),
        update: jest.fn(({ data }: { data: Where }) => {
          setUser(data);
          return Promise.resolve({});
        }),
        updateMany: jest.fn(
          ({ where, data }: { where: Where; data: Where }) => {
            if (where.photo_storage_key === null && storedKey !== null) {
              return Promise.resolve({ count: 0 });
            }
            setUser(data);
            return Promise.resolve({ count: 1 });
          },
        ),
        count: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(
            storedKey !== null && where.photo_storage_key === storedKey ? 1 : 0,
          ),
        ),
      },
      cvMetadata: {
        findUnique: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(
            ((r) => (r ? { ...r } : null))(rows.find((r) => matches(r, where))),
          ),
        ),
        findMany: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(
            rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
          ),
        ),
        findFirst: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(
            ((r) => (r ? { ...r } : null))(rows.find((r) => matches(r, where))),
          ),
        ),
        update: jest.fn(({ where, data }: { where: Where; data: Where }) => {
          const hit = rows.filter((r) => matches(r, where));
          if (hit.length === 0) return Promise.reject(notFound());
          hit.forEach((r) => apply(r, data));
          return Promise.resolve({});
        }),
        updateMany: jest.fn(
          ({ where, data }: { where: Where; data: Where }) => {
            const hit = rows.filter((r) => matches(r, where));
            hit.forEach((r) => apply(r, data));
            return Promise.resolve({ count: hit.length });
          },
        ),
        count: jest.fn(({ where }: { where: Where }) =>
          Promise.resolve(rows.filter((r) => matches(r, where)).length),
        ),
      },
    };
    self.current = prisma;
    const storage = {
      upload: jest.fn((_b: Buffer, key: string) =>
        Promise.resolve({ path: `elsewhere/${key}`, url: 'https://x' }),
      ),
      delete: jest.fn((_key: string) => Promise.resolve()),
      read: jest.fn((_key: string) => Promise.resolve(jpeg)),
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
    const profile = () => ({ key: storedKey, focus: storedFocus });
    const row = (id: string) => rows.find((r) => r.id === id) as Row;
    return { service, prisma, storage, logger, profile, row };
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

    it('reads the previous key and saves the new one under the photo lock', async () => {
      const { service, prisma } = setup(`${KEY_PREFIX}old.jpg`, []);

      await service.upload(USER, jpeg);

      expect(prisma.$transaction.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.appUser.findUnique.mock.invocationCallOrder[0],
      );
      expect(
        prisma.appUser.findUnique.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.appUser.update.mock.invocationCallOrder[0]);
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

    it('clears the thumbnail, and only that, of the CVs on photo templates that follow the profile', async () => {
      const { service, prisma, storage } = setup();

      await service.upload(USER, jpeg);

      expect(prisma.cvMetadata.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          template: { has_photo_spot: true },
          photo_storage_key: null,
        },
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
        where: { id: 'cv1', auth0_user_id: USER, updated_at: UPDATED_AT },
        data: {
          thumbnail_storage_location_key: null,
          updated_at: UPDATED_AT,
        },
      });
      expect(storage.delete).toHaveBeenCalledWith(THUMB_PATH);
      expect(storage.delete).not.toHaveBeenCalledWith(PDF_PATH);
    });

    it('touches no CV when none is on a photo template', async () => {
      const { service, prisma, storage } = setup(null, []);

      await service.upload(USER, jpeg);

      expect(prisma.cvMetadata.updateMany).not.toHaveBeenCalled();
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('fails when a clear fails so the user can retry, and still deletes the previous file, which a retry could not find', async () => {
      const previous = `${KEY_PREFIX}old.jpg`;
      const { service, prisma, storage } = setup(previous);
      prisma.cvMetadata.updateMany.mockRejectedValue(new Error('db down'));

      await expect(service.upload(USER, jpeg)).rejects.toThrow('db down');
      expect(storage.delete).toHaveBeenCalledWith(previous);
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
      expect(storage.delete).not.toHaveBeenCalledWith(PDF_PATH);
    });

    it('still clears the renders without a photo, so a retry after a failure finishes the job', async () => {
      const { service, prisma, storage } = setup(null);

      await service.remove(USER);

      expect(prisma.appUser.update).not.toHaveBeenCalled();
      expect(prisma.cvMetadata.updateMany).toHaveBeenCalledTimes(1);
      expect(storage.delete.mock.calls).toEqual([[THUMB_PATH]]);
    });

    it('survives a failed file delete with a warning', async () => {
      const { service, storage, logger } = setup(`${KEY_PREFIX}a.jpg`);
      storage.delete.mockRejectedValue(new Error('gone'));

      await expect(service.remove(USER)).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
      expect(storage.delete).toHaveBeenCalledTimes(2);
    });

    it('fails when a clear fails, and still deletes the photo file, whose key a retry could not find', async () => {
      const key = `${KEY_PREFIX}a.jpg`;
      const { service, prisma, storage } = setup(key);
      prisma.cvMetadata.updateMany.mockRejectedValue(new Error('db down'));

      await expect(service.remove(USER)).rejects.toThrow('db down');
      expect(storage.delete).toHaveBeenCalledWith(key);
    });
  });

  describe('clearRenders (through remove everywhere)', () => {
    const cleared = async (row: Record<string, unknown>) => {
      const { service, prisma } = setup(null, [cvRow(row)]);
      await service.remove(USER, true);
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

      await service.remove(USER, true);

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

      await service.remove(USER, true);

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

    // It frames 66 real photos one at a time (about 1.5 s here, past Jest's 5 s default on a loaded CI runner)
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
    }, 30_000);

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
      expect(result.focus).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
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
      expect(storage.delete).not.toHaveBeenCalledWith(PDF_PATH);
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

      expect((await service.photoFor(USER)).focus).toEqual({
        x: 0.5,
        y: 0.5,
        zoom: 1,
      });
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

  describe('a photo per CV', () => {
    const P = `${KEY_PREFIX}profile.jpg`;
    const A = `${KEY_PREFIX}a.jpg`;
    const THUMB2_URL =
      'https://files/thumbnails/auth0_user1/cvs/cv-cv2-abc123.webp';
    const THUMB2_PATH = 'thumbnails/auth0_user1/cvs/cv-cv2-abc123.webp';
    const PDF2_PATH = 'users/auth0_user1/cvs/cv2.pdf';
    const profileFocus = { x: 0.1, y: 0.2, zoom: 1.2 };
    const ownFocus = { x: 0.7, y: 0.8, zoom: 2 };
    const finalized = (id: string, overrides: Record<string, unknown> = {}) =>
      cvRow({
        id,
        status: 'FINALIZED',
        thumbnail_storage_location_key: id === 'cv2' ? THUMB2_URL : THUMB_URL,
        pdf_storage_location_key: id === 'cv2' ? PDF2_PATH : PDF_PATH,
        ...overrides,
      });
    /** Never touched: its renders, status and photo are as they were. */
    const untouched = (cv: ReturnType<typeof cvRow>, key: string | null) => {
      expect(cv.photo_storage_key).toBe(key);
      expect(cv.status).toBe('FINALIZED');
      expect(cv.thumbnail_storage_location_key).toBe(THUMB2_URL);
      expect(cv.pdf_storage_location_key).toBe(PDF2_PATH);
    };

    describe('what a CV shows', () => {
      const rows = () => [
        cvRow({ id: 'cv1', photo_storage_key: A, photo_focus: ownFocus }),
        cvRow({ id: 'cv2' }),
        cvRow({ id: 'cv3', photo_storage_key: A }),
      ];

      it('shows its own photo with its own focus before the profile photo', async () => {
        const { service, storage } = setup(P, rows(), profileFocus);

        const result = await service.photoForCv(USER, 'cv1');

        expect(result.own).toBe(true);
        expect(result.focus).toEqual(ownFocus);
        expect(storage.read).toHaveBeenCalledWith(A);
        expect(storage.read).not.toHaveBeenCalledWith(P);
      });

      it('shows the profile photo and focus when it has none of its own', async () => {
        const { service, storage } = setup(P, rows(), profileFocus);

        const result = await service.photoForCv(USER, 'cv2');

        expect(result.own).toBe(false);
        expect(result.focus).toEqual(profileFocus);
        expect(storage.read).toHaveBeenCalledWith(P);
      });

      it('uses the default focus, not the profile focus, for an own photo without one', async () => {
        const { service } = setup(P, rows(), profileFocus);

        const result = await service.photoForCv(USER, 'cv3');

        expect(result.own).toBe(true);
        expect(result.focus).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
      });

      it('shows the placeholder (no photo) with neither', async () => {
        const { service, storage } = setup(null, rows().slice(1, 2));

        await expect(service.photoForCv(USER, 'cv2')).resolves.toEqual({
          photo: null,
          original: null,
          focus: null,
          own: false,
        });
        await expect(service.dataUriFor(USER, 'cv2')).resolves.toBeNull();
        expect(storage.read).not.toHaveBeenCalled();
      });

      it('prints the own photo through dataUriFor', async () => {
        const { service, storage } = setup(P, rows(), profileFocus);

        await service.dataUriFor(USER, 'cv1');
        expect(storage.read).toHaveBeenLastCalledWith(A);
        await service.dataUriFor(USER, 'cv2');
        expect(storage.read).toHaveBeenLastCalledWith(P);
      });
    });

    describe('replacing the photo of one CV', () => {
      it('leaves another CV with the same photo untouched, key, focus, renders and status', async () => {
        const { service, prisma, storage, profile, row } = setup(P, [
          finalized('cv1', { photo_storage_key: P, photo_focus: ownFocus }),
          finalized('cv2', { photo_storage_key: P, photo_focus: ownFocus }),
        ]);

        const { photo_storage_key } = await service.uploadForCv(
          USER,
          'cv1',
          jpeg,
        );

        const a = row('cv1');
        expect(a.photo_storage_key).toBe(photo_storage_key);
        expect(a.photo_focus).toBeNull();
        expect(a.thumbnail_storage_location_key).toBeNull();
        expect(a.pdf_storage_location_key).toBeNull();
        expect(a.status).toBe('DRAFT');
        const b = row('cv2');
        untouched(b, P);
        expect(b.photo_focus).toEqual(ownFocus);
        expect(profile().key).toBe(P);
        expect(prisma.cvMetadata.updateMany).toHaveBeenCalledWith({
          where: { id: 'cv1', auth0_user_id: USER, updated_at: UPDATED_AT },
          data: {
            photo_storage_key,
            photo_focus: Prisma.DbNull,
            updated_at: UPDATED_AT,
          },
        });
        expect(storage.delete).toHaveBeenCalledWith(THUMB_PATH);
        expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
        expect(storage.delete).not.toHaveBeenCalledWith(THUMB2_PATH);
        expect(storage.delete).not.toHaveBeenCalledWith(PDF2_PATH);
        // The old file is still the profile photo and CV B's
        expect(storage.delete).not.toHaveBeenCalledWith(P);
      });

      it('keeps the status_before_archive and updated_at rules of the profile clear', async () => {
        const { service, prisma } = setup(P, [
          cvRow({
            status: 'ARCHIVED',
            status_before_archive: 'FINALIZED',
            photo_storage_key: P,
          }),
        ]);

        await service.uploadForCv(USER, 'cv1', jpeg);

        expect(prisma.cvMetadata.updateMany).toHaveBeenCalledWith({
          where: { id: 'cv1', auth0_user_id: USER, updated_at: UPDATED_AT },
          data: {
            thumbnail_storage_location_key: null,
            pdf_storage_location_key: null,
            status_before_archive: 'DRAFT',
            updated_at: UPDATED_AT,
          },
        });
      });

      it('deletes the old file once the last CV and profile using it let go', async () => {
        const { service, storage } = setup(null, [
          cvRow({ id: 'cv1', photo_storage_key: A }),
          cvRow({ id: 'cv2', photo_storage_key: A }),
        ]);

        await service.uploadForCv(USER, 'cv1', jpeg);
        expect(storage.delete).not.toHaveBeenCalledWith(A);
        await service.uploadForCv(USER, 'cv2', jpeg);
        expect(storage.delete).toHaveBeenCalledWith(A);
      });

      it('makes the first photo anyone adds the profile photo, and a later one does not', async () => {
        const { service, profile, row } = setup(null, [
          finalized('cv1'),
          finalized('cv2'),
          cvRow({ id: 'cv3', thumbnail_storage_location_key: THUMB2_URL }),
        ]);

        const first = await service.uploadForCv(USER, 'cv1', jpeg);
        expect(profile().key).toBe(first.photo_storage_key);
        expect(profile().focus).toBe(Prisma.DbNull);
        // A CV following the profile now shows it, so its render goes
        expect(row('cv3').thumbnail_storage_location_key).toBeNull();

        const second = await service.uploadForCv(USER, 'cv2', jpeg);
        expect(profile().key).toBe(first.photo_storage_key);
        expect(row('cv2').photo_storage_key).toBe(second.photo_storage_key);
        expect(row('cv1').photo_storage_key).toBe(first.photo_storage_key);
      });
    });

    describe('framing the photo of one CV', () => {
      it('pins a CV that follows the profile photo and leaves the others alone', async () => {
        const { service, prisma, profile, row } = setup(
          P,
          [finalized('cv1'), finalized('cv2')],
          profileFocus,
        );

        await service.setFocusForCv(USER, 'cv1', ownFocus);

        expect(row('cv1').photo_storage_key).toBe(P);
        expect(row('cv1').photo_focus).toEqual(ownFocus);
        expect(row('cv1').status).toBe('DRAFT');
        expect(row('cv1').pdf_storage_location_key).toBeNull();
        untouched(row('cv2'), null);
        expect(row('cv2').photo_focus).toBeNull();
        expect(profile()).toEqual({ key: P, focus: profileFocus });
        expect(prisma.appUser.update).not.toHaveBeenCalled();
      });

      it('does not take a profile photo the profile dropped after it was read: a conflict, and the CV stays unpinned', async () => {
        const { service, prisma, row } = setup(null, [finalized('cv1')]);
        // The read still sees the photo, which is gone when the write comes
        prisma.appUser.findUnique.mockImplementationOnce(() =>
          Promise.resolve({ photo_storage_key: P, photo_focus: null }),
        );

        await expect(
          service.setFocusForCv(USER, 'cv1', ownFocus),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(row('cv1').photo_storage_key).toBeNull();
        expect(row('cv1').status).toBe('FINALIZED');
      });

      it('frames an own photo in place', async () => {
        const { service, row } = setup(P, [
          finalized('cv1', { photo_storage_key: A }),
        ]);

        await service.setFocusForCv(USER, 'cv1', ownFocus);

        expect(row('cv1').photo_storage_key).toBe(A);
        expect(row('cv1').photo_focus).toEqual(ownFocus);
      });

      it('refuses when there is no photo at all, and changes nothing', async () => {
        const { service, prisma } = setup(null, [finalized('cv1')]);

        const error = await service
          .setFocusForCv(USER, 'cv1', ownFocus)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe(
          'There is no photo to frame',
        );
        expect(prisma.cvMetadata.update).not.toHaveBeenCalled();
        expect(prisma.cvMetadata.updateMany).not.toHaveBeenCalled();
      });
    });

    describe('removing the photo of one CV', () => {
      it('falls back to the profile photo, with its focus, and clears that CV only', async () => {
        const { service, storage, row } = setup(
          P,
          [
            finalized('cv1', { photo_storage_key: A, photo_focus: ownFocus }),
            finalized('cv2', { photo_storage_key: A }),
          ],
          profileFocus,
        );

        await service.removeForCv(USER, 'cv1');

        expect(row('cv1').photo_storage_key).toBeNull();
        expect(row('cv1').photo_focus).toBeNull();
        expect(row('cv1').status).toBe('DRAFT');
        untouched(row('cv2'), A);
        // CV 2 still uses the file
        expect(storage.delete).not.toHaveBeenCalledWith(A);
        const shown = await service.photoForCv(USER, 'cv1');
        expect(shown.own).toBe(false);
        expect(shown.focus).toEqual(profileFocus);
        expect(storage.read).toHaveBeenLastCalledWith(P);

        await service.removeForCv(USER, 'cv2');
        expect(storage.delete).toHaveBeenCalledWith(A);
      });

      it('shows the placeholder when there is no profile photo either', async () => {
        const { service } = setup(null, [
          finalized('cv1', { photo_storage_key: A }),
        ]);

        await service.removeForCv(USER, 'cv1');

        await expect(service.dataUriFor(USER, 'cv1')).resolves.toBeNull();
      });
    });

    describe('changing the profile photo', () => {
      it('leaves CVs with their own photo alone and clears only the thumbnail of the followers, whose PDF and status stay', async () => {
        const { service, row, storage } = setup(P, [
          finalized('cv1', { photo_storage_key: A, photo_focus: ownFocus }),
          finalized('cv2'),
        ]);

        await service.upload(USER, jpeg);

        expect(row('cv1').photo_storage_key).toBe(A);
        expect(row('cv1').status).toBe('FINALIZED');
        expect(row('cv1').thumbnail_storage_location_key).toBe(THUMB_URL);
        expect(row('cv1').pdf_storage_location_key).toBe(PDF_PATH);
        expect(row('cv2').status).toBe('FINALIZED');
        expect(row('cv2').thumbnail_storage_location_key).toBeNull();
        expect(row('cv2').pdf_storage_location_key).toBe(PDF2_PATH);
        expect(storage.delete).toHaveBeenCalledWith(THUMB2_PATH);
        expect(storage.delete).not.toHaveBeenCalledWith(PDF2_PATH);
      });

      it('framing it clears only the thumbnail of the followers', async () => {
        const { service, row } = setup(P, [
          finalized('cv1', { photo_storage_key: P }),
          finalized('cv2'),
        ]);

        await service.setFocus(USER, ownFocus);

        expect(row('cv1').status).toBe('FINALIZED');
        expect(row('cv1').thumbnail_storage_location_key).toBe(THUMB_URL);
        expect(row('cv2').status).toBe('FINALIZED');
        expect(row('cv2').thumbnail_storage_location_key).toBeNull();
        expect(row('cv2').pdf_storage_location_key).toBe(PDF2_PATH);
      });

      it('keeps the old file while a CV still uses it, and deletes it with the last one', async () => {
        const { service, storage } = setup(P, [
          cvRow({ id: 'cv1', photo_storage_key: P }),
        ]);

        await service.upload(USER, jpeg);
        expect(storage.delete).not.toHaveBeenCalledWith(P);

        await service.removeForCv(USER, 'cv1');
        expect(storage.delete).toHaveBeenCalledWith(P);
      });

      it('removing it keeps the CVs on their own copies, and the file', async () => {
        const { service, profile, row, storage } = setup(P, [
          finalized('cv1', { photo_storage_key: P, photo_focus: ownFocus }),
          finalized('cv2'),
        ]);

        await service.remove(USER);

        expect(profile().key).toBeNull();
        expect(row('cv1').photo_storage_key).toBe(P);
        expect(row('cv1').status).toBe('FINALIZED');
        expect(row('cv2').status).toBe('FINALIZED');
        expect(row('cv2').pdf_storage_location_key).toBe(PDF2_PATH);
        expect(row('cv2').thumbnail_storage_location_key).toBeNull();
        expect(storage.delete).not.toHaveBeenCalledWith(P);
      });

      it('removing it everywhere clears every CV and deletes every file once', async () => {
        const { service, profile, row, storage } = setup(P, [
          finalized('cv1', { photo_storage_key: A, photo_focus: ownFocus }),
          finalized('cv2', { photo_storage_key: P }),
          cvRow({ id: 'cv3' }),
        ]);

        await service.remove(USER, true);

        expect(profile()).toEqual({ key: null, focus: Prisma.DbNull });
        for (const id of ['cv1', 'cv2', 'cv3']) {
          expect(row(id).photo_storage_key).toBeNull();
          expect(row(id).photo_focus).toBeNull();
          expect(row(id).thumbnail_storage_location_key).toBeNull();
          expect(row(id).pdf_storage_location_key).toBeNull();
        }
        expect(row('cv1').status).toBe('DRAFT');
        expect(row('cv2').status).toBe('DRAFT');
        const deleted = storage.delete.mock.calls.map(([key]) => key);
        expect(deleted.filter((key) => key === P)).toHaveLength(1);
        expect(deleted.filter((key) => key === A)).toHaveLength(1);
      });
    });

    describe('an export that pinned the profile photo to a CV', () => {
      it('keeps showing it when the profile photo changes or goes, and is never cleared', async () => {
        const pinned = finalized('cv1', {
          photo_storage_key: P,
          photo_focus: ownFocus,
        });
        const { service, profile, row, storage } = setup(P, [pinned]);

        await service.upload(USER, jpeg);
        expect(profile().key).not.toBe(P);
        await service.remove(USER);

        const shown = await service.photoForCv(USER, 'cv1');
        expect(shown.own).toBe(true);
        expect(shown.focus).toEqual(ownFocus);
        expect(storage.read).toHaveBeenLastCalledWith(P);
        expect(row('cv1').status).toBe('FINALIZED');
        expect(row('cv1').pdf_storage_location_key).toBe(PDF_PATH);
        expect(storage.delete).not.toHaveBeenCalledWith(P);
      });
    });

    describe('updated_at', () => {
      const LATER = new Date(UPDATED_AT.getTime() + 5000);

      it.each([
        [
          'uploadForCv',
          (s: UserPhotoService) => s.uploadForCv(USER, 'cv1', jpeg),
        ],
        [
          'setFocusForCv',
          (s: UserPhotoService) => s.setFocusForCv(USER, 'cv1', ownFocus),
        ],
        ['removeForCv', (s: UserPhotoService) => s.removeForCv(USER, 'cv1')],
        ['remove everywhere', (s: UserPhotoService) => s.remove(USER, true)],
      ])('%s leaves it as it was', async (_name, act) => {
        const { service, row } = setup(P, [
          finalized('cv1', { photo_storage_key: A }),
        ]);

        await act(service);

        expect(row('cv1').updated_at).toEqual(UPDATED_AT);
      });

      it('does not rewind a save that landed after the photo write read it', async () => {
        const { service, prisma, row } = setup(P, [
          finalized('cv1', { photo_storage_key: A }),
        ]);
        // A save lands right after the CV is read
        const read = prisma.cvMetadata.findUnique.getMockImplementation()!;
        prisma.cvMetadata.findUnique.mockImplementationOnce((args) =>
          read(args).then((snapshot) => {
            row('cv1').updated_at = LATER;
            return snapshot;
          }),
        );

        const { photo_storage_key } = await service.uploadForCv(
          USER,
          'cv1',
          jpeg,
        );

        expect(row('cv1').photo_storage_key).toBe(photo_storage_key);
        expect(row('cv1').updated_at).toEqual(LATER);
      });

      it('does not rewind a save that landed after the clear read it, and clears what the save left', async () => {
        const saved =
          'https://files/thumbnails/auth0_user1/cvs/cv-cv1-zzz999.webp';
        const savedPath = 'thumbnails/auth0_user1/cvs/cv-cv1-zzz999.webp';
        const { service, prisma, row, storage } = setup(P, [finalized('cv1')]);
        // A save lands right after the CVs are read
        const read = prisma.cvMetadata.findMany.getMockImplementation()!;
        prisma.cvMetadata.findMany.mockImplementationOnce((args) =>
          read(args).then((snapshot) => {
            row('cv1').updated_at = LATER;
            row('cv1').thumbnail_storage_location_key = saved;
            return snapshot;
          }),
        );

        await service.setFocus(USER, ownFocus);

        expect(row('cv1').updated_at).toEqual(LATER);
        expect(row('cv1').thumbnail_storage_location_key).toBeNull();
        expect(storage.delete).toHaveBeenCalledWith(savedPath);
        expect(storage.delete).not.toHaveBeenCalledWith(THUMB_PATH);
      });

      it('tells the user to retry when the CV keeps changing under a photo write', async () => {
        const { service, prisma } = setup(P, [
          finalized('cv1', { photo_storage_key: A }),
        ]);
        prisma.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.removeForCv(USER, 'cv1')).rejects.toBeInstanceOf(
          ConflictException,
        );
        expect(prisma.cvMetadata.updateMany).toHaveBeenCalledTimes(2);
      });

      it('leaves the renders and their files alone when the CV keeps changing under a clear', async () => {
        const { service, prisma, row, storage, logger } = setup(P, [
          finalized('cv1'),
        ]);
        prisma.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.setFocus(USER, ownFocus)).resolves.toBeUndefined();

        expect(row('cv1').thumbnail_storage_location_key).toBe(THUMB_URL);
        expect(storage.delete).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('cv1'),
        );
      });
    });

    describe('a PDF with the face, whatever the template', () => {
      const plain = { has_photo_spot: false };

      it('removing the photo everywhere clears it on a plain template, and only for a CV that had a photo', async () => {
        const { service, row, storage } = setup(P, [
          finalized('cv1', { ...plain, photo_storage_key: A }),
          finalized('cv2', plain),
        ]);

        await service.remove(USER, true);

        expect(row('cv1').status).toBe('DRAFT');
        expect(row('cv1').pdf_storage_location_key).toBeNull();
        expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
        untouched(row('cv2'), null);
      });

      it.each([
        ['removeForCv', (s: UserPhotoService) => s.removeForCv(USER, 'cv1')],
        [
          'uploadForCv',
          (s: UserPhotoService) => s.uploadForCv(USER, 'cv1', jpeg),
        ],
        [
          'setFocusForCv',
          (s: UserPhotoService) => s.setFocusForCv(USER, 'cv1', ownFocus),
        ],
      ])('%s clears it for that CV', async (_name, act) => {
        const { service, row, storage } = setup(P, [
          finalized('cv1', { ...plain, photo_storage_key: A }),
        ]);

        await act(service);

        expect(row('cv1').status).toBe('DRAFT');
        expect(row('cv1').pdf_storage_location_key).toBeNull();
        expect(storage.delete).toHaveBeenCalledWith(PDF_PATH);
      });
    });

    describe('a photo write that answers 409', () => {
      it('deletes the file uploadForCv just stored, which no row holds', async () => {
        const { service, prisma, storage } = setup(P, [
          finalized('cv1', { photo_storage_key: A }),
        ]);
        prisma.cvMetadata.updateMany.mockResolvedValue({ count: 0 });

        await expect(
          service.uploadForCv(USER, 'cv1', jpeg),
        ).rejects.toBeInstanceOf(ConflictException);

        const stored = storage.upload.mock.calls[0][1];
        expect(storage.delete).toHaveBeenCalledWith(stored);
        expect(storage.delete).not.toHaveBeenCalledWith(A);
      });
    });

    describe('a failed clear', () => {
      it.each([
        [
          'uploadForCv',
          (s: UserPhotoService) => s.uploadForCv(USER, 'cv1', jpeg),
        ],
        ['removeForCv', (s: UserPhotoService) => s.removeForCv(USER, 'cv1')],
      ])(
        '%s still deletes the old file, whose key a retry could not find',
        async (_name, act) => {
          const { service, prisma, storage } = setup(P, [
            finalized('cv1', { photo_storage_key: A }),
          ]);
          prisma.cvMetadata.findMany.mockRejectedValue(new Error('db down'));

          await expect(act(service)).rejects.toThrow('db down');

          expect(storage.delete).toHaveBeenCalledWith(A);
        },
      );
    });

    describe('releaseFile', () => {
      it('deletes the file only when neither the profile nor a CV uses it', async () => {
        const { service, storage } = setup(P, [
          cvRow({ id: 'cv1', photo_storage_key: A }),
        ]);

        await service.releaseFile(USER, P);
        await service.releaseFile(USER, A);
        await service.releaseFile(USER, `${KEY_PREFIX}free.jpg`);
        await service.releaseFile(USER, null);

        expect(storage.delete.mock.calls).toEqual([[`${KEY_PREFIX}free.jpg`]]);
      });

      it('counts under the user lock, and deletes only after the lock is let go', async () => {
        const { service, prisma, storage } = setup(null, []);
        let open = false;
        prisma.$transaction.mockImplementationOnce(async (write) => {
          open = true;
          try {
            return await write({ ...prisma });
          } finally {
            open = false;
          }
        });
        storage.delete.mockImplementation(() => {
          expect(open).toBe(false);
          return Promise.resolve();
        });

        await service.releaseFile(USER, A);

        expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
          prisma.appUser.count.mock.invocationCallOrder[0],
        );
        expect(storage.delete).toHaveBeenCalledWith(A);
      });

      it('counts only the rows of that user', async () => {
        const { service, prisma } = setup(null, []);

        await service.releaseFile(USER, A);

        expect(prisma.appUser.count).toHaveBeenCalledWith({
          where: { auth0_user_id: USER, photo_storage_key: A },
        });
        expect(prisma.cvMetadata.count).toHaveBeenCalledWith({
          where: { auth0_user_id: USER, photo_storage_key: A },
        });
      });

      it('warns, and does not throw, when the delete fails', async () => {
        const { service, storage, logger } = setup(null, []);
        storage.delete.mockRejectedValue(new Error('gone'));

        await expect(service.releaseFile(USER, A)).resolves.toBeUndefined();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('gone'),
        );
      });

      it('keeps the file when the count fails', async () => {
        const { service, prisma, storage, logger } = setup(null, []);
        prisma.cvMetadata.count.mockRejectedValue(new Error('db down'));

        await expect(service.releaseFile(USER, A)).resolves.toBeUndefined();
        expect(storage.delete).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalled();
      });
    });

    describe("a CV that is not the user's", () => {
      const foreign = () => [
        cvRow({
          id: 'cv9',
          auth0_user_id: 'auth0|other',
          photo_storage_key: `users/other/photos/x.jpg`,
        }),
      ];

      it('is a 404 on every CV route, and nothing is stored or changed', async () => {
        const { service, prisma, storage } = setup(P, foreign());
        const calls = [
          () => service.photoForCv(USER, 'cv9'),
          () => service.uploadForCv(USER, 'cv9', jpeg),
          () => service.setFocusForCv(USER, 'cv9', ownFocus),
          () => service.removeForCv(USER, 'cv9'),
          () => service.photoForCv(USER, 'nope'),
        ];

        for (const call of calls) {
          await expect(call()).rejects.toBeInstanceOf(NotFoundException);
        }
        expect(storage.upload).not.toHaveBeenCalled();
        expect(storage.delete).not.toHaveBeenCalled();
        expect(prisma.cvMetadata.update).not.toHaveBeenCalled();
        expect(prisma.cvMetadata.updateMany).not.toHaveBeenCalled();
        expect(prisma.appUser.update).not.toHaveBeenCalled();
      });

      it('never gives its photo to dataUriFor: the profile photo is printed', async () => {
        const { service, storage } = setup(P, foreign());

        await service.dataUriFor(USER, 'cv9');

        expect(storage.read).toHaveBeenCalledTimes(1);
        expect(storage.read).toHaveBeenCalledWith(P);
      });
    });
  });
});
