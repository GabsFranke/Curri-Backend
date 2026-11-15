/**
 * Real-database checks of the blog (`blog.service.ts`): a post and its
 * images written in one go and read back, the list's order and total, the
 * search (every word, in any field, any case), a post's previous and next
 * (ties by id), the image lookup by post, two publishes racing for one
 * slug (one 409, its files deleted, the winner's kept), an update replacing
 * a post's fields and images but keeping its publish date and report, two
 * updates of one post at once (only the last one's files kept) and a delete
 * taking the image rows and its translations with it (cascade), and a
 * translation shown in its language with the original's cover and images.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   BLOG_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/blog --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every post it writes has a slug made for the run and is deleted
 * afterwards. Files go to an in-memory storage.
 */
import { randomUUID } from 'crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { EmailService } from '../email/email.service';
import type { LoggerService } from '../logger/logger.service';
import type { StorageService } from '../storage/storage.service.interface';
import { BlogReportService } from './blog-report.service';
import { BlogService } from './blog.service';
import type { CreateBlogPostDto } from './dto/blog.dto';

jest.setTimeout(120_000);

const DB_URL = process.env.BLOG_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set BLOG_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const SLUG_PREFIX = `zz-blog-test-${RUN}`;
const STORAGE_URL = 'memory://';

/** A storage keeping files in a map; uploads wait a little, so publishes overlap. */
class MemoryStorage {
  readonly files = new Map<string, Buffer>();

  async upload(buffer: Buffer, path: string) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    this.files.set(path, buffer);
    return { path, url: `${STORAGE_URL}${path}` };
  }

  delete(path: string) {
    this.files.delete(path);
    return Promise.resolve();
  }

  getPathFromUrl(url: string) {
    return url.slice(STORAGE_URL.length);
  }

  getCacheableUrl(storageKey: string) {
    return Promise.resolve(`/static/${this.getPathFromUrl(storageKey)}`);
  }
}

const file = (name: string, content = name): Express.Multer.File =>
  ({
    fieldname: 'images',
    originalname: name,
    mimetype: 'image/png',
    size: Buffer.byteLength(content),
    buffer: Buffer.from(content),
  }) as Express.Multer.File;

/** The unique key of a post's English original. */
const english = (slug: string) => ({
  slug_language: { slug, language: 'en' },
});

const post = (slug: string, title = `Post ${slug}`): CreateBlogPostDto => ({
  slug,
  title,
  description: `About ${slug}`,
  excerpt: `Excerpt of ${slug}`,
  bodyMarkdown: 'Intro\n\n![Shot](images/shot.png)',
  coverImage: 'cover.png',
  images: [
    { file: 'cover.png', alt: 'The cover', width: 1440, height: 900 },
    { file: 'shot.png', alt: 'A shot', width: 800, height: 600 },
  ],
});

describe('Blog on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const storage = new MemoryStorage();
  const config = {
    get: (name: string, fallback?: string) =>
      name === 'BACKEND_URL' ? 'https://api.example.test' : fallback,
  } as unknown as ConfigService;
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
  } as unknown as LoggerService;
  const service = new BlogService(
    prisma as unknown as PrismaService,
    storage as unknown as StorageService,
    config,
    logger,
  );
  const reports = new BlogReportService(
    prisma as unknown as PrismaService,
    {
      sendGenericEmail: jest.fn().mockResolvedValue({}),
    } as unknown as EmailService,
    {
      get: (name: string) =>
        name === 'BLOG_REPORT_EMAIL' ? 'owner@example.test' : undefined,
    } as unknown as ConfigService,
    {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    } as unknown as LoggerService,
  );

  const cleanUp = () =>
    prisma.blogPost.deleteMany({
      where: { slug: { startsWith: SLUG_PREFIX } },
    });

  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  it('writes a post with its images and reads it back', async () => {
    const slug = `${SLUG_PREFIX}-read`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);

    const detail = await service.get(slug);
    expect(detail).toMatchObject({
      slug,
      coverImageUrl: `/blog/images/${slug}/cover.png`,
      coverImageAlt: 'The cover',
      bodyMarkdown: `Intro\n\n![Shot](/blog/images/${slug}/shot.png)`,
      images: [
        {
          url: `/blog/images/${slug}/cover.png`,
          alt: 'The cover',
          width: 1440,
          height: 900,
        },
        {
          url: `/blog/images/${slug}/shot.png`,
          alt: 'A shot',
          width: 800,
          height: 600,
        },
      ],
    });

    const location = await service.imageLocation(slug, 'shot.png');
    expect(location).toMatch(
      new RegExp(
        `^https://api\\.example\\.test/static/blog/${slug}/[0-9a-f-]{36}/shot\\.png$`,
      ),
    );
    const rows = await prisma.blogImage.findMany({
      where: { post: { slug } },
      select: { file_name: true, content_type: true, bytes: true },
      orderBy: { file_name: 'asc' },
    });
    expect(rows).toEqual([
      { file_name: 'cover.png', content_type: 'image/png', bytes: 9 },
      { file_name: 'shot.png', content_type: 'image/png', bytes: 8 },
    ]);
  });

  it('finds an image only on its own post', async () => {
    const slug = `${SLUG_PREFIX}-other`;
    await service.create(
      {
        ...post(slug),
        coverImage: undefined,
        images: [],
        bodyMarkdown: 'No images',
      },
      [],
    );

    await expect(
      service.imageLocation(slug, 'cover.png'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('lists newest first, page by page, with the total', async () => {
    const slugs = [1, 2, 3].map((n) => `${SLUG_PREFIX}-list-${n}`);
    for (const slug of slugs) {
      await service.create(
        { ...post(slug), coverImage: undefined, images: [], bodyMarkdown: 'x' },
        [],
      );
    }
    // Far in the future, so these three lead the list whatever else the
    // database holds.
    for (const [index, slug] of slugs.entries()) {
      await prisma.blogPost.update({
        where: english(slug),
        data: { published_at: new Date(Date.UTC(2100, 0, 1 + index)) },
      });
    }

    const total = await prisma.blogPost.count();
    const first = await service.list(1, 2);
    const second = await service.list(2, 2);

    expect(first.total).toBe(total);
    expect(first.items.map((item) => item.slug)).toEqual([slugs[2], slugs[1]]);
    expect(second.items[0].slug).toBe(slugs[0]);
    expect(first.items[0]).toMatchObject({
      coverImageUrl: null,
      coverImageAlt: null,
      publishedAt: '2100-01-03T00:00:00.000Z',
    });
  });

  /** A post without images, its fields overridden, published at `at`. */
  const writePost = async (
    slug: string,
    at: Date,
    fields: Partial<CreateBlogPostDto> = {},
  ) => {
    await service.create(
      {
        ...post(slug),
        coverImage: undefined,
        images: [],
        bodyMarkdown: 'Body',
        ...fields,
      },
      [],
    );
    await prisma.blogPost.update({
      where: english(slug),
      data: { published_at: at },
    });
  };

  it('searches every word, each in any field and any case, page by page', async () => {
    const word = `zq${RUN}`;
    const day = (n: number) => new Date(Date.UTC(1950, 0, n));
    const both = `${SLUG_PREFIX}-search-both`;
    const upper = `${SLUG_PREFIX}-search-upper`;
    const alphaOnly = `${SLUG_PREFIX}-search-alpha`;
    const betaOnly = `${SLUG_PREFIX}-search-beta`;
    await writePost(both, day(1), {
      title: `Tailor a CV ${word}alpha`,
      bodyMarkdown: `Text ${word}beta text`,
    });
    await writePost(upper, day(2), {
      description: `About ${word.toUpperCase()}ALPHA`,
      excerpt: `${word}Beta`,
    });
    await writePost(alphaOnly, day(3), { excerpt: `${word}alpha` });
    await writePost(betaOnly, day(4), { bodyMarkdown: `${word}BETA` });

    const slugs = (list: { items: { slug: string }[] }) =>
      list.items.map((item) => item.slug);

    const bothWords = await service.list(1, 12, [
      `${word}ALPHA`,
      `${word}beta`,
    ]);
    expect(slugs(bothWords)).toEqual([upper, both]);
    expect(bothWords.total).toBe(2);

    const first = await service.list(1, 2, [`${word}alpha`]);
    const second = await service.list(2, 2, [`${word}alpha`]);
    expect(slugs(first)).toEqual([alphaOnly, upper]);
    expect(slugs(second)).toEqual([both]);
    expect([first.total, second.total]).toEqual([3, 3]);

    expect(await service.list(1, 12, [`${word}gamma`])).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('links each post to the closest older and newer one, ties by id, the same both ways', async () => {
    // The oldest and the newest posts of the database, and two in between
    // published at the same time.
    const oldest = `${SLUG_PREFIX}-nav-oldest`;
    const tieA = `${SLUG_PREFIX}-nav-tie-a`;
    const tieB = `${SLUG_PREFIX}-nav-tie-b`;
    const newest = `${SLUG_PREFIX}-nav-newest`;
    const tie = new Date(Date.UTC(2150, 0, 1));
    await writePost(oldest, new Date(Date.UTC(1900, 0, 1)));
    await writePost(tieA, tie);
    await writePost(tieB, tie);
    await writePost(newest, new Date(Date.UTC(2200, 0, 1)));
    const [lower, higher] = (
      await prisma.blogPost.findMany({
        where: { slug: { in: [tieA, tieB] } },
        orderBy: { id: 'asc' },
        select: { slug: true },
      })
    ).map((row) => row.slug);
    const link = (slug: string) => ({ slug, title: `Post ${slug}` });

    const first = await service.get(oldest);
    const middleOlder = await service.get(lower);
    const middleNewer = await service.get(higher);
    const last = await service.get(newest);

    expect(first.previous).toBeNull();
    expect(first.next).not.toBeNull();
    expect(last.next).toBeNull();
    expect(last.previous).toEqual(link(higher));
    expect(middleNewer).toMatchObject({
      previous: link(lower),
      next: link(newest),
    });
    expect(middleOlder.next).toEqual(link(higher));
    expect(middleOlder.previous).not.toBeNull();
    expect(middleOlder.previous?.slug).not.toBe(higher);
  });

  it('lets one of two publishes racing for a slug win, and deletes the files of the other', async () => {
    const slug = `${SLUG_PREFIX}-race`;
    const filesBefore = new Set(storage.files.keys());
    const upload = jest.spyOn(storage, 'upload');

    const results = await Promise.allSettled([
      service.create(post(slug, 'First'), [
        file('cover.png', 'first'),
        file('shot.png', 'first'),
      ]),
      service.create(post(slug, 'Second'), [
        file('cover.png', 'second'),
        file('shot.png', 'second'),
      ]),
    ]);

    // Both passed the check for an existing slug and stored their files: the
    // unique index decided.
    expect(upload).toHaveBeenCalledTimes(4);
    upload.mockRestore();
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const winner = await prisma.blogPost.findUniqueOrThrow({
      where: english(slug),
      select: { title: true, images: { select: { storage_key: true } } },
    });
    const added = [...storage.files.keys()].filter(
      (path) => !filesBefore.has(path),
    );
    expect(added.sort()).toEqual(
      winner.images
        .map((image) => storage.getPathFromUrl(image.storage_key))
        .sort(),
    );
    const content = winner.title === 'First' ? 'first' : 'second';
    for (const path of added) {
      expect(storage.files.get(path)?.toString()).toBe(content);
    }
  });

  /** A post's id, dates, report and image rows, as stored. */
  const stored = (slug: string) =>
    prisma.blogPost.findUniqueOrThrow({
      where: english(slug),
      select: {
        id: true,
        title: true,
        body_markdown: true,
        published_at: true,
        updated_at: true,
        report_markdown: true,
        reported_at: true,
        images: {
          select: { file_name: true, alt: true, storage_key: true },
          orderBy: { file_name: 'asc' },
        },
      },
    });

  const paths = (images: { storage_key: string }[]) =>
    images.map((image) => storage.getPathFromUrl(image.storage_key));

  it('replaces a post and its images, keeping its URL, publish date and report, and deletes the old files', async () => {
    const slug = `${SLUG_PREFIX}-update`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);
    await reports.send(slug, '# Report on the publish');
    const before = await stored(slug);

    await expect(
      service.update(
        slug,
        {
          ...post(slug, 'Updated title'),
          bodyMarkdown: 'New intro\n\n![A new shot](images/new-shot.png)',
          images: [
            {
              file: 'cover.png',
              alt: 'The new cover',
              width: 1200,
              height: 630,
            },
            {
              file: 'new-shot.png',
              alt: 'A new shot',
              width: 640,
              height: 480,
            },
          ],
        },
        [file('cover.png', 'new cover'), file('new-shot.png', 'new shot')],
      ),
    ).resolves.toEqual({ slug, url: `/blog/${slug}` });

    const after = await stored(slug);
    expect(after).toMatchObject({
      id: before.id,
      title: 'Updated title',
      body_markdown: `New intro\n\n![A new shot](/blog/images/${slug}/new-shot.png)`,
      published_at: before.published_at,
      report_markdown: '# Report on the publish',
      reported_at: before.reported_at,
    });
    expect(after.updated_at.getTime()).toBeGreaterThan(
      before.updated_at.getTime(),
    );
    expect(after.images.map(({ file_name, alt }) => [file_name, alt])).toEqual([
      ['cover.png', 'The new cover'],
      ['new-shot.png', 'A new shot'],
    ]);

    const oldPaths = paths(before.images);
    const newPaths = paths(after.images);
    expect(oldPaths.some((path) => storage.files.has(path))).toBe(false);
    expect(newPaths.map((path) => storage.files.get(path)?.toString())).toEqual(
      ['new cover', 'new shot'],
    );
    const folder = (path: string) => path.slice(0, path.lastIndexOf('/'));
    expect(folder(newPaths[0])).not.toBe(folder(oldPaths[0]));

    await expect(service.get(slug)).resolves.toMatchObject({
      coverImageUrl: `/blog/images/${slug}/cover.png`,
      coverImageAlt: 'The new cover',
    });
    await expect(service.imageLocation(slug, 'shot.png')).rejects.toMatchObject(
      { status: 404 },
    );
  });

  it('replaces a post with one without images or cover', async () => {
    const slug = `${SLUG_PREFIX}-update-bare`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);
    const before = await stored(slug);

    await service.update(
      slug,
      { ...post(slug), coverImage: null, images: [], bodyMarkdown: 'Text' },
      [],
    );

    const after = await stored(slug);
    expect(after.images).toEqual([]);
    expect(paths(before.images).some((path) => storage.files.has(path))).toBe(
      false,
    );
    await expect(service.get(slug)).resolves.toMatchObject({
      bodyMarkdown: 'Text',
      coverImageUrl: null,
      images: [],
    });
  });

  it('lets two updates of one post at once keep only the files of the last one', async () => {
    const slug = `${SLUG_PREFIX}-update-race`;
    await service.create(post(slug), [
      file('cover.png', 'first'),
      file('shot.png', 'first'),
    ]);

    await Promise.all(
      ['second', 'third'].map((title) =>
        service.update(slug, post(slug, title), [
          file('cover.png', title),
          file('shot.png', title),
        ]),
      ),
    );

    // The second update to take the post row read the rows the first one
    // wrote, so it deleted that one's files, and nothing is left over.
    const last = await stored(slug);
    const live = paths(last.images).sort();
    const kept = [...storage.files.keys()]
      .filter((path) => path.startsWith(`blog/${slug}/`))
      .sort();
    expect(kept).toEqual(live);
    for (const path of live) {
      expect(storage.files.get(path)?.toString()).toBe(last.title);
    }
  });

  it('deletes a post with its image rows and files', async () => {
    const slug = `${SLUG_PREFIX}-delete`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);
    const { id, images } = await prisma.blogPost.findUniqueOrThrow({
      where: english(slug),
      select: { id: true, images: { select: { storage_key: true } } },
    });

    await service.remove(slug);

    expect(
      await prisma.blogPost.findUnique({ where: english(slug) }),
    ).toBeNull();
    expect(await prisma.blogImage.count({ where: { post_id: id } })).toBe(0);
    for (const image of images) {
      expect(storage.files.has(storage.getPathFromUrl(image.storage_key))).toBe(
        false,
      );
    }
    await expect(service.remove(slug)).rejects.toMatchObject({ status: 404 });
  });

  it('keeps translations with their original: shown in their language, the cover and images of the original, deleted with it', async () => {
    const slug = `${SLUG_PREFIX}-translated`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);
    const original = await prisma.blogPost.findUniqueOrThrow({
      where: english(slug),
      select: { id: true, published_at: true },
    });

    await expect(
      service.putTranslation(slug, 'es', {
        title: 'Titulo',
        description: 'Descripcion',
        excerpt: 'Extracto',
        body_markdown: `Intro

![Captura](images/shot.png)

![Portada](/blog/images/${slug}/cover.png)`,
      }),
    ).resolves.toEqual({
      slug,
      language: 'es',
      url: `https://curri-ai.com/es/blog/${slug}`,
    });
    await service.putTranslation(slug, 'es', {
      title: 'Titulo nuevo',
      description: 'Descripcion',
      excerpt: 'Extracto',
      body_markdown: 'Texto',
    });
    await service.putTranslation(slug, 'fr', {
      title: 'Titre',
      description: 'Description',
      excerpt: 'Extrait',
      body_markdown: 'Texte',
    });

    // One row per language, replaced in place and linked to the original.
    const rows = await prisma.blogPost.findMany({
      where: { slug },
      select: { language: true, original_id: true, published_at: true },
      orderBy: { language: 'asc' },
    });
    expect(rows.map((row) => row.language)).toEqual(['en', 'es', 'fr']);
    expect(
      rows.filter((row) => row.language !== 'en').map((row) => row.original_id),
    ).toEqual([original.id, original.id]);
    expect(rows[1].published_at).toEqual(original.published_at);

    const es = await service.get(slug, 'es');
    expect(es).toMatchObject({
      title: 'Titulo nuevo',
      coverImageUrl: `/blog/images/${slug}/cover.png`,
      coverImageAlt: 'The cover',
      languages: ['en', 'es', 'fr'],
      images: [
        { url: `/blog/images/${slug}/cover.png` },
        { url: `/blog/images/${slug}/shot.png` },
      ],
    });
    await expect(service.get(slug, 'pt')).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.get(slug)).resolves.toMatchObject({
      title: `Post ${slug}`,
      languages: ['en', 'es', 'fr'],
    });

    // The list of a language holds only its posts; English holds the original.
    const spanish = await service.list(1, 50, [], 'es');
    expect(spanish.items.map((item) => item.slug)).toContain(slug);
    expect(spanish.languagesWithPosts).toEqual(
      expect.arrayContaining(['en', 'es', 'fr']),
    );
    const englishTitles = (await service.list(1, 50)).items
      .filter((item) => item.slug === slug)
      .map((item) => item.title);
    expect(englishTitles).toEqual([`Post ${slug}`]);

    // The original's images, whatever language links them.
    await expect(service.imageLocation(slug, 'shot.png')).resolves.toContain(
      `/static/blog/${slug}/`,
    );

    // Missing: pt, de and it are still to do.
    const missing = (await service.missingTranslations()).find(
      (entry) => entry.slug === slug,
    );
    expect(missing?.missing).toEqual(['pt', 'de', 'it']);

    await service.removeTranslation(slug, 'fr');
    expect(await service.get(slug)).toMatchObject({ languages: ['en', 'es'] });
    await expect(service.removeTranslation(slug, 'fr')).rejects.toMatchObject({
      status: 404,
    });

    // A report goes to the original.
    await reports.send(slug, '# Report');
    expect(
      (await reports.list(50)).items.filter((item) => item.slug === slug),
    ).toHaveLength(1);

    // Deleting the original deletes its translations and its files.
    await service.remove(slug);
    expect(await prisma.blogPost.count({ where: { slug } })).toBe(0);
  });

  it('refuses a translation whose body links to an image the original does not have', async () => {
    const slug = `${SLUG_PREFIX}-translated-bad`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);

    await expect(
      service.putTranslation(slug, 'es', {
        title: 'Titulo',
        description: 'Descripcion',
        excerpt: 'Extracto',
        body_markdown: `![x](/blog/images/${slug}/other.png)`,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.putTranslation(`${slug}-none`, 'es', {
        title: 'Titulo',
        description: 'Descripcion',
        excerpt: 'Extracto',
        body_markdown: 'Texto',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await prisma.blogPost.count({ where: { slug } })).toBe(1);
  });

  it('keeps each report with its post and lists them newest first, a resent one replacing the old', async () => {
    const [first, second, silent] = ['first', 'second', 'silent'].map(
      (name) => `${SLUG_PREFIX}-report-${name}`,
    );
    for (const slug of [first, second, silent]) {
      await service.create(post(slug), [file('cover.png'), file('shot.png')]);
    }

    await reports.send(first, '# First report');
    await reports.send(second, '# Second report');
    await reports.send(first, '# First report, sent again');

    // The update test keeps a report too.
    const ours = (await reports.list(50)).items.filter((item) =>
      item.slug.startsWith(`${SLUG_PREFIX}-report-`),
    );
    expect(ours.map((item) => [item.slug, item.markdown])).toEqual([
      [first, '# First report, sent again'],
      [second, '# Second report'],
    ]);
    expect(ours.every((item) => item.reportedAt >= item.publishedAt)).toBe(
      true,
    );
  });
});
