/**
 * Real-database checks of the blog (`blog.service.ts`): a post and its
 * images written in one go and read back, the list's order and total, the
 * image lookup by post, two publishes racing for one slug (one 409, its
 * files deleted, the winner's kept) and a delete taking the image rows
 * with it (cascade).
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
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import type { StorageService } from '../storage/storage.service.interface';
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

const post = (slug: string, title = `Post ${slug}`): CreateBlogPostDto => ({
  slug,
  title,
  description: `About ${slug}`,
  excerpt: `Excerpt of ${slug}`,
  bodyMarkdown: '![Cover](images/cover.png)\n\n![Shot](images/shot.png)',
  coverImage: 'cover.png',
  images: [
    { file: 'cover.png', alt: 'The cover', width: 1440, height: 900 },
    { file: 'shot.png', alt: 'A shot', width: 800, height: 600 },
  ],
});

describe('Blog on a real database (5899)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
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
      bodyMarkdown: `![Cover](/blog/images/${slug}/cover.png)\n\n![Shot](/blog/images/${slug}/shot.png)`,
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
        where: { slug },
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
      where: { slug },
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

  it('deletes a post with its image rows and files', async () => {
    const slug = `${SLUG_PREFIX}-delete`;
    await service.create(post(slug), [file('cover.png'), file('shot.png')]);
    const { id, images } = await prisma.blogPost.findUniqueOrThrow({
      where: { slug },
      select: { id: true, images: { select: { storage_key: true } } },
    });

    await service.remove(slug);

    expect(await prisma.blogPost.findUnique({ where: { slug } })).toBeNull();
    expect(await prisma.blogImage.count({ where: { post_id: id } })).toBe(0);
    for (const image of images) {
      expect(storage.files.has(storage.getPathFromUrl(image.storage_key))).toBe(
        false,
      );
    }
    await expect(service.remove(slug)).rejects.toMatchObject({ status: 404 });
  });
});
