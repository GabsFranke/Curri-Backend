import {
  isTemplateImageSuffix,
  pageKeysOf,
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
});
