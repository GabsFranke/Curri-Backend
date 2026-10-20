import { cvThumbnailPath, needsCvThumbnail } from './cv-thumbnail.store';

describe('cv-thumbnail.store', () => {
  it('names each generation of a CV thumbnail differently, in WebP by default', () => {
    const first = cvThumbnailPath('user_1', 'cv-1', undefined, 1_000_000);
    const later = cvThumbnailPath('user_1', 'cv-1', undefined, 2_000_000);

    expect(first).toBe(
      `thumbnails/user_1/cvs/cv-cv-1-${(1_000_000).toString(36)}.webp`,
    );
    expect(later).not.toBe(first);
    expect(cvThumbnailPath('user_1', 'cv-1', '.jpg', 1_000_000)).toMatch(
      /\.jpg$/,
    );
  });

  it('asks for a thumbnail when a CV has none or an old JPEG one', () => {
    expect(needsCvThumbnail(null)).toBe(true);
    expect(needsCvThumbnail(undefined)).toBe(true);
    expect(needsCvThumbnail('')).toBe(true);
    expect(
      needsCvThumbnail(
        'https://storage.googleapis.com/b/thumbnails/u/cvs/cv-1.jpg',
      ),
    ).toBe(true);
    expect(
      needsCvThumbnail(
        'https://storage.googleapis.com/b/thumbnails/u/cvs/cv-1-abc.webp',
      ),
    ).toBe(false);
  });
});
