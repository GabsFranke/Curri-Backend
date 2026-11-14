import {
  isTemplateImageSuffix,
  localizedKeysOf,
  localizedPreviewOf,
  pageKeysOf,
  saveLocalizedCardKey,
  saveLocalizedPageKeys,
  templateImageGeneratedAt,
  templateImagePath,
} from './template-thumbnail.store';

describe('template image files', () => {
  describe('templateImagePath', () => {
    it('is a WebP named by the template and the time, in the owner folder', () => {
      expect(
        templateImagePath('auth0_u1', 't1', { now: parseInt('abc12345', 36) }),
      ).toBe('thumbnails/auth0_u1/templates/template-t1-abc12345.webp');
    });

    it('puts a seed in the public folder and a page after the time', () => {
      expect(
        templateImagePath(null, 't1', {
          now: parseInt('abc12345', 36),
          page: 2,
        }),
      ).toBe('thumbnails/public/templates/template-t1-abc12345-p2.webp');
    });

    it('puts the locale after the time and before the page', () => {
      const now = parseInt('abc12345', 36);
      expect(templateImagePath(null, 't1', { now, locale: 'es' })).toBe(
        'thumbnails/public/templates/template-t1-abc12345-es.webp',
      );
      expect(
        templateImagePath(null, 't1', { now, locale: 'es', page: 1 }),
      ).toBe('thumbnails/public/templates/template-t1-abc12345-es-p1.webp');
    });

    it('is a new path for each generation', () => {
      expect(templateImagePath('u', 't1', { now: 1_800_000_000_000 })).not.toBe(
        templateImagePath('u', 't1', { now: 1_800_000_000_001 }),
      );
    });
  });

  describe('isTemplateImageSuffix', () => {
    it.each([
      '.jpg',
      '-1761400000000.jpg',
      '-mw4jae1h.jpg',
      '-abc12345.webp',
      '-abc12345-p1.webp',
      '-abc12345-p2.webp',
      '-abc12345-es.webp',
      '-abc12345-es-p1.webp',
    ])('accepts %s', (rest) => {
      expect(isTemplateImageSuffix(rest)).toBe(true);
    });

    it.each([
      '',
      '.png',
      '.webp',
      '-.webp',
      '-abc12345-p0.webp',
      '-abc12345-p.webp',
      '-ABC.webp',
      '-ABC.jpg',
      '-.jpg',
      '-abc12345.webp.exe',
      '-abc12345-esp.webp',
      '-abc12345-es-p0.webp',
      '-abc12345-es-es.webp',
      '/../x.webp',
      '2.jpg',
    ])('rejects %s', (rest) => {
      expect(isTemplateImageSuffix(rest)).toBe(false);
    });
  });

  describe('templateImageGeneratedAt', () => {
    const now = parseInt('zzzzzzzz', 36);

    it('reads the time from a card or page name', () => {
      const time = parseInt('abc12345', 36);
      for (const name of [
        'thumbnails/u/templates/template-t1-abc12345.webp',
        'thumbnails/u/templates/template-t1-abc12345-p2.webp',
        'thumbnails/u/templates/template-t1-abc12345-es.webp',
        'thumbnails/u/templates/template-t1-abc12345-es-p2.webp',
      ]) {
        expect(templateImageGeneratedAt(name, now)).toBe(time);
      }
    });

    it('is null for names with no time, including an old uuid .jpg', () => {
      expect(
        templateImageGeneratedAt(
          'thumbnails/u/templates/template-0b6f2c9e-1a2b-4c3d-8e9f-0123456789ab.jpg',
          now,
        ),
      ).toBeNull();
      expect(
        templateImageGeneratedAt('thumbnails/u/cvs/cv-c1-abc12345.webp', now),
      ).toBeNull();
    });

    it('is null for a time ahead of now', () => {
      expect(
        templateImageGeneratedAt('x/template-t1-zzzzzzzz.webp', 1000),
      ).toBeNull();
    });
  });

  it('reads page keys from a stored value, and none from anything else', () => {
    expect(pageKeysOf(['a', 'b'])).toEqual(['a', 'b']);
    expect(pageKeysOf(['a', 3, null])).toEqual(['a']);
    expect(pageKeysOf(null)).toEqual([]);
    expect(pageKeysOf({ a: 1 })).toEqual([]);
  });

  describe('localized previews', () => {
    const value = {
      es: { card: 'c-es', pages: ['p1-es', 'p2-es'] },
      fr: { card: 'c-fr' },
      de: { pages: ['p1-de', 3] },
      it: 'not an object',
    };

    it('reads the card and the pages of a locale, and none of one that has nothing', () => {
      expect(localizedPreviewOf(value, 'es')).toEqual({
        card: 'c-es',
        pages: ['p1-es', 'p2-es'],
      });
      expect(localizedPreviewOf(value, 'fr')).toEqual({
        card: 'c-fr',
        pages: [],
      });
      expect(localizedPreviewOf(value, 'de')).toEqual({
        card: null,
        pages: ['p1-de'],
      });
      for (const locale of ['it', 'pt', '__proto__', 'constructor']) {
        expect(localizedPreviewOf(value, locale)).toEqual({
          card: null,
          pages: [],
        });
      }
    });

    it.each([null, undefined, 'x', 3, ['es']])(
      'is empty for the stored value %j',
      (stored) => {
        expect(localizedPreviewOf(stored, 'es')).toEqual({
          card: null,
          pages: [],
        });
        expect(localizedKeysOf(stored)).toEqual([]);
      },
    );

    it('lists every key in use, for the cleanup', () => {
      expect(localizedKeysOf(value).sort()).toEqual(
        ['c-es', 'c-fr', 'p1-de', 'p1-es', 'p2-es'].sort(),
      );
    });
  });

  describe('saving the keys of a locale', () => {
    const prisma = () => ({
      $executeRaw: jest.fn(() => Promise.resolve(1)),
      $queryRaw: jest.fn(() => Promise.resolve([{ found: 1 }])),
    });

    it('saves the card over the key read, binding the locale, the key and the previous key', async () => {
      const db = prisma();

      await expect(
        saveLocalizedCardKey(db as never, 't1', 'es', 'new', 'old'),
      ).resolves.toBe('saved');

      const [, ...values] = db.$executeRaw.mock
        .calls[0] as unknown as unknown[];
      expect(values).toEqual(
        expect.arrayContaining(['es', 'new', 't1', 'old']),
      );
    });

    it('saves the pages as a JSON array over the previous one, or over none', async () => {
      const db = prisma();

      await saveLocalizedPageKeys(db as never, 't1', 'es', ['a', 'b'], null);
      await saveLocalizedPageKeys(db as never, 't1', 'es', ['c'], ['a', 'b']);

      const bound = db.$executeRaw.mock.calls.map(
        ([, ...values]) => values as unknown[],
      );
      expect(bound[0]).toEqual(
        expect.arrayContaining([JSON.stringify(['a', 'b']), null]),
      );
      expect(bound[1]).toEqual(
        expect.arrayContaining([
          JSON.stringify(['c']),
          JSON.stringify(['a', 'b']),
        ]),
      );
    });

    it('says superseded when another render saved first and missing when the template is gone', async () => {
      const db = prisma();
      db.$executeRaw.mockResolvedValue(0);

      await expect(
        saveLocalizedCardKey(db as never, 't1', 'es', 'new', 'old'),
      ).resolves.toBe('superseded');

      db.$queryRaw.mockResolvedValue([]);
      await expect(
        saveLocalizedPageKeys(db as never, 't1', 'es', ['a'], null),
      ).resolves.toBe('missing');
    });
  });
});
