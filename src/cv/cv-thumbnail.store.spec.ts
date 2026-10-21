import {
  cvThumbnailGeneratedAt,
  cvThumbnailPath,
  hasCvContent,
  isOwnCvThumbnailPath,
  needsCvThumbnail,
} from './cv-thumbnail.store';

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

  it('asks for a thumbnail generated more than 5 minutes before the CV was last updated', () => {
    const generated = Date.UTC(2026, 0, 15, 12);
    const key = `https://storage.googleapis.com/b/thumbnails/u/cvs/cv-1-${generated.toString(36)}.webp`;
    const updatedAfter = (ms: number) => new Date(generated + ms);

    expect(needsCvThumbnail(key, updatedAfter(5 * 60 * 1000 + 1))).toBe(true);
    expect(needsCvThumbnail(key, updatedAfter(5 * 60 * 1000))).toBe(false);
    expect(needsCvThumbnail(key, updatedAfter(-60 * 1000))).toBe(false);
    expect(needsCvThumbnail(key)).toBe(false);
    // No time in the name: nothing to compare.
    expect(
      needsCvThumbnail(
        'https://storage.googleapis.com/b/thumbnails/u/cvs/cv-1-abc.webp',
        updatedAfter(60 * 60 * 1000),
      ),
    ).toBe(false);
  });

  it("recognises only the CV's own thumbnail files", () => {
    const own = (path: string) => isOwnCvThumbnailPath(path, 'user_1', 'cv-1');

    expect(own('thumbnails/user_1/cvs/cv-cv-1.jpg')).toBe(true);
    expect(own('thumbnails/user_1/cvs/cv-cv-1-kx3f.webp')).toBe(true);
    // Another user's, another CV's (even one whose id starts the same), a template's.
    expect(own('thumbnails/user_2/cvs/cv-cv-1.jpg')).toBe(false);
    expect(own('thumbnails/user_1/cvs/cv-cv-12.jpg')).toBe(false);
    expect(own('thumbnails/public/templates/template-1.jpg')).toBe(false);
    expect(own('thumbnails/user_1/cvs/cv-cv-1-kx3f.webp/../../x.jpg')).toBe(
      false,
    );
  });

  it('reads when a file was generated from its name', () => {
    const time = Date.UTC(2026, 9, 20);
    expect(
      cvThumbnailGeneratedAt(
        `https://storage.googleapis.com/b/thumbnails/u/cvs/cv-1-${time.toString(36)}.webp`,
      ),
    ).toBe(time);
    expect(cvThumbnailGeneratedAt('thumbnails/u/cvs/cv-1.jpg')).toBeNull();
    // A copied JPEG carries its time too; an old one named by its UUID does not.
    expect(
      cvThumbnailGeneratedAt(
        `thumbnails/u/cvs/cv-123e4567-e89b-12d3-a456-426614174000-${time.toString(36)}.jpg`,
      ),
    ).toBe(time);
    expect(
      cvThumbnailGeneratedAt(
        'thumbnails/u/cvs/cv-123e4567-e89b-12d3-a456-426614174000.jpg',
      ),
    ).toBeNull();
    expect(
      cvThumbnailGeneratedAt('thumbnails/public/templates/template-1.jpg'),
    ).toBeNull();
  });

  it('sees content in a name, a summary or any entry, not in an empty draft', () => {
    const emptyDraft = {
      about_me: { full_name: '', target_job_title: '', email: '', phone: '' },
      summary: '  ',
      experience: [],
      skills: { categorized: [] },
    };
    expect(hasCvContent(emptyDraft)).toBe(false);
    expect(hasCvContent(null)).toBe(false);
    expect(
      hasCvContent({ ...emptyDraft, about_me: { full_name: 'Ana Ruiz' } }),
    ).toBe(true);
    expect(hasCvContent({ ...emptyDraft, summary: 'Engineer' })).toBe(true);
    expect(
      hasCvContent({ ...emptyDraft, experience: [{ title: 'Dev' }] }),
    ).toBe(true);
  });
});
