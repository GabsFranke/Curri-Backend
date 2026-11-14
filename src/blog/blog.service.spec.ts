import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import type { StorageService } from '../storage/storage.service.interface';
import { BLOG_IMAGE_CACHE_CONTROL, BlogService } from './blog.service';
import type { CreateBlogPostDto } from './dto/blog.dto';

const STORAGE_BASE = 'https://storage.example.com/bucket/';

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError(`Prisma ${code}`, {
    code,
    clientVersion: 'test',
  });
}

function upload(
  originalname: string,
  mimetype = 'image/png',
  size = 1234,
): Express.Multer.File {
  return {
    fieldname: 'images',
    originalname,
    mimetype,
    size,
    buffer: Buffer.from(originalname),
  } as Express.Multer.File;
}

function post(overrides: Partial<CreateBlogPostDto> = {}): CreateBlogPostDto {
  return {
    slug: 'tailor-a-cv',
    title: 'Tailor a CV',
    description: 'How to tailor a CV.',
    excerpt: 'A short guide.',
    bodyMarkdown:
      'Intro\n\n![The board](images/board.webp)\n\n[Full size](images/board.webp)',
    coverImage: 'editor.png',
    images: [
      { file: 'editor.png', alt: 'The editor', width: 1440, height: 900 },
      { file: 'board.webp', alt: 'The board', width: 1200, height: 800 },
    ],
    ...overrides,
  };
}

const uploads = () => [
  upload('board.webp', 'image/webp', 99),
  upload('editor.png'),
];

/** The body `post()` is stored with: its image targets rewritten. */
const STORED_BODY =
  'Intro\n\n![The board](/blog/images/tailor-a-cv/board.webp)\n\n[Full size](/blog/images/tailor-a-cv/board.webp)';

/**
 * Posts and uploads `create` and `update` both refuse with a 400: the case,
 * the post, its uploads and a part of the message.
 */
const INVALID_POSTS: [
  string,
  CreateBlogPostDto,
  Express.Multer.File[],
  string,
][] = [
  [
    'an upload not in images',
    post(),
    [...uploads(), upload('extra.png')],
    'extra.png is not in images',
  ],
  [
    'a listed image not uploaded',
    post(),
    [upload('editor.png')],
    'Images not uploaded: board.webp',
  ],
  [
    'a file uploaded twice',
    post(),
    [...uploads(), upload('editor.png')],
    'editor.png more than once',
  ],
  [
    'a file that is not png, jpeg or webp',
    post(),
    [upload('board.webp', 'image/gif'), upload('editor.png')],
    'must be png, jpeg or webp',
  ],
  [
    'a file over 5 MB',
    post(),
    [
      upload('board.webp', 'image/webp', 5 * 1024 * 1024 + 1),
      upload('editor.png'),
    ],
    'larger than 5 MB',
  ],
  [
    'a cover that is not one of the images',
    post({ coverImage: 'other.png' }),
    uploads(),
    'coverImage other.png is not in images',
  ],
  [
    'markdown that references an image not in images',
    post({ bodyMarkdown: '![Gone](images/gone.png)' }),
    uploads(),
    'not in images: gone.png',
  ],
  [
    'markdown linking to images/ or ./images/ targets it cannot serve',
    post({
      bodyMarkdown:
        '![Editor](./images/editor.png)\n\n[board]: images/board.webp?v=2',
    }),
    uploads(),
    'cannot serve: ./images/editor.png, images/board.webp?v=2',
  ],
  [
    'images over 30 MB together',
    post({
      images: Array.from({ length: 7 }, (_, i) => ({
        file: `shot-${i}.png`,
        alt: `Shot ${i}`,
        width: 800,
        height: 600,
      })),
      coverImage: undefined,
      bodyMarkdown: 'Text',
    }),
    Array.from({ length: 7 }, (_, i) =>
      upload(`shot-${i}.png`, 'image/png', 4.5 * 1024 * 1024),
    ),
    'Images total 31.5 MB; a post takes at most 30 MB of images',
  ],
];

/** A stored post row with the columns the list and the post read. */
function row(slug: string, overrides: Record<string, unknown> = {}) {
  return {
    slug,
    title: `Title ${slug}`,
    description: `Description ${slug}`,
    excerpt: `Excerpt ${slug}`,
    cover_image_file: 'cover.webp',
    published_at: new Date('2026-10-20T10:00:00.000Z'),
    updated_at: new Date('2026-10-21T10:00:00.000Z'),
    images: [
      { file_name: 'cover.webp', alt: 'Cover', width: 1440, height: 900 },
      { file_name: 'shot.png', alt: 'Shot', width: 800, height: 600 },
    ],
    original: null,
    ...overrides,
  };
}

describe('BlogService', () => {
  /** The client the update's transaction writes with. */
  let tx: {
    blogPost: { update: jest.Mock };
    blogImage: {
      findMany: jest.Mock;
      deleteMany: jest.Mock;
      createMany: jest.Mock;
    };
  };
  let prisma: {
    $transaction: jest.Mock;
    blogPost: {
      findMany: jest.Mock;
      count: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      delete: jest.Mock;
      upsert: jest.Mock;
      deleteMany: jest.Mock;
    };
    blogImage: { findFirst: jest.Mock };
  };
  let storage: {
    upload: jest.Mock;
    delete: jest.Mock;
    getPathFromUrl: jest.Mock;
    getCacheableUrl: jest.Mock;
  };
  let backendUrl: string | undefined;
  let logger: { log: jest.Mock; warn: jest.Mock };
  let service: BlogService;

  beforeEach(() => {
    tx = {
      blogPost: { update: jest.fn().mockResolvedValue({}) },
      blogImage: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    prisma = {
      $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
        run(tx),
      ),
      blogPost: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      blogImage: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    storage = {
      upload: jest.fn((_buffer: Buffer, path: string) =>
        Promise.resolve({ path, url: `${STORAGE_BASE}${path}` }),
      ),
      delete: jest.fn().mockResolvedValue(undefined),
      getPathFromUrl: jest.fn((url: string) => url.slice(STORAGE_BASE.length)),
      getCacheableUrl: jest.fn(),
    };
    backendUrl = undefined;
    const config = {
      get: jest.fn((name: string, fallback?: string) =>
        name === 'BACKEND_URL' ? (backendUrl ?? fallback) : undefined,
      ),
    };
    logger = { log: jest.fn(), warn: jest.fn() };
    service = new BlogService(
      prisma as unknown as PrismaService,
      storage as unknown as StorageService,
      config as unknown as ConfigService,
      logger as unknown as LoggerService,
    );
  });

  /** The storage paths uploaded, in order. */
  const uploadedPaths = () =>
    storage.upload.mock.calls.map(([, path]) => path as string);

  /** The storage paths deleted, in order. */
  const deletedPaths = () =>
    storage.delete.mock.calls.map(([path]) => path as string);

  describe('create', () => {
    it('stores each image in a folder of its own and writes the post with them', async () => {
      await expect(service.create(post(), uploads())).resolves.toEqual({
        slug: 'tailor-a-cv',
        url: '/blog/tailor-a-cv',
      });

      const paths = uploadedPaths();
      expect(paths).toHaveLength(2);
      const folder = paths[0].slice(0, paths[0].lastIndexOf('/'));
      expect(folder).toMatch(/^blog\/tailor-a-cv\/[0-9a-f-]{36}$/);
      expect(paths).toEqual([`${folder}/editor.png`, `${folder}/board.webp`]);
      expect(storage.upload).toHaveBeenCalledWith(
        Buffer.from('editor.png'),
        `${folder}/editor.png`,
        'image/png',
        { cacheControl: BLOG_IMAGE_CACHE_CONTROL },
      );

      expect(prisma.blogPost.create).toHaveBeenCalledWith({
        data: {
          slug: 'tailor-a-cv',
          title: 'Tailor a CV',
          description: 'How to tailor a CV.',
          excerpt: 'A short guide.',
          body_markdown: STORED_BODY,
          cover_image_file: 'editor.png',
          images: {
            create: [
              {
                file_name: 'editor.png',
                storage_key: `${STORAGE_BASE}${folder}/editor.png`,
                content_type: 'image/png',
                alt: 'The editor',
                width: 1440,
                height: 900,
                bytes: 1234,
              },
              {
                file_name: 'board.webp',
                storage_key: `${STORAGE_BASE}${folder}/board.webp`,
                content_type: 'image/webp',
                alt: 'The board',
                width: 1200,
                height: 800,
                bytes: 99,
              },
            ],
          },
        },
      });
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('publishes a post without images or cover', async () => {
      await service.create(
        post({
          bodyMarkdown: 'Text only',
          coverImage: undefined,
          images: undefined,
        }),
        [],
      );

      expect(storage.upload).not.toHaveBeenCalled();
      expect(prisma.blogPost.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          body_markdown: 'Text only',
          cover_image_file: null,
          images: { create: [] },
        }),
      });
    });

    it('takes a null coverImage as no cover', async () => {
      await service.create(
        post({
          bodyMarkdown: 'Text only',
          coverImage: null,
          images: undefined,
        }),
        [],
      );

      expect(prisma.blogPost.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ cover_image_file: null }),
      });
    });

    it('answers 409 for a slug in use, before uploading anything', async () => {
      prisma.blogPost.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(service.create(post(), uploads())).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(storage.upload).not.toHaveBeenCalled();
      expect(prisma.blogPost.create).not.toHaveBeenCalled();
    });

    it('deletes the files it stored and answers 409 when it loses the race for the slug', async () => {
      prisma.blogPost.create.mockRejectedValue(prismaError('P2002'));

      await expect(service.create(post(), uploads())).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(storage.delete.mock.calls.map(([path]) => path)).toEqual(
        uploadedPaths(),
      );
    });

    it('deletes the files it stored and rethrows when the write fails', async () => {
      const failure = new Error('connection lost');
      prisma.blogPost.create.mockRejectedValue(failure);

      await expect(service.create(post(), uploads())).rejects.toBe(failure);
      expect(storage.delete).toHaveBeenCalledTimes(2);
    });

    it('deletes the files already stored when an upload fails, and keeps the upload error', async () => {
      const failure = new InternalServerErrorException('upload failed');
      storage.upload
        .mockImplementationOnce((_buffer: Buffer, path: string) =>
          Promise.resolve({ path, url: `${STORAGE_BASE}${path}` }),
        )
        .mockRejectedValueOnce(failure);

      await expect(service.create(post(), uploads())).rejects.toBe(failure);
      expect(storage.delete.mock.calls.map(([path]) => path)).toEqual([
        uploadedPaths()[0],
      ]);
      expect(prisma.blogPost.create).not.toHaveBeenCalled();
    });

    it('still answers with the write error when deleting a file fails', async () => {
      prisma.blogPost.create.mockRejectedValue(prismaError('P2002'));
      storage.delete.mockRejectedValue(new Error('storage down'));

      await expect(service.create(post(), uploads())).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('takes images of exactly 30 MB together', async () => {
      const images = Array.from({ length: 6 }, (_, i) => ({
        file: `shot-${i}.png`,
        alt: `Shot ${i}`,
        width: 800,
        height: 600,
      }));
      const files = images.map(({ file }) =>
        upload(file, 'image/png', 5 * 1024 * 1024),
      );

      await service.create(
        post({ images, coverImage: undefined, bodyMarkdown: 'Text' }),
        files,
      );

      expect(storage.upload).toHaveBeenCalledTimes(6);
    });

    it.each(INVALID_POSTS)(
      'answers 400 for %s, before storing anything',
      async (_case, input, files, message) => {
        const error = await service
          .create(input, files)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toContain(message);
        expect(prisma.blogPost.findUnique).not.toHaveBeenCalled();
        expect(storage.upload).not.toHaveBeenCalled();
      },
    );
  });

  describe('update', () => {
    const OLD_FOLDER = 'blog/tailor-a-cv/old-upload';

    beforeEach(() => {
      prisma.blogPost.findUnique.mockResolvedValue({ id: 'post-1' });
      tx.blogImage.findMany.mockResolvedValue([
        { storage_key: `${STORAGE_BASE}${OLD_FOLDER}/editor.png` },
        { storage_key: `${STORAGE_BASE}${OLD_FOLDER}/shot.png` },
      ]);
    });

    const update = (input = post(), files = uploads()) =>
      service.update('tailor-a-cv', input, files);

    it('replaces the fields and images of the post, the new files in a folder of their own', async () => {
      await expect(update()).resolves.toEqual({
        slug: 'tailor-a-cv',
        url: '/blog/tailor-a-cv',
      });

      expect(prisma.blogPost.findUnique).toHaveBeenCalledWith({
        where: { slug_language: { slug: 'tailor-a-cv', language: 'en' } },
        select: { id: true },
      });
      const paths = uploadedPaths();
      const folder = paths[0].slice(0, paths[0].lastIndexOf('/'));
      expect(folder).toMatch(/^blog\/tailor-a-cv\/[0-9a-f-]{36}$/);
      expect(paths).toEqual([`${folder}/editor.png`, `${folder}/board.webp`]);
      expect(storage.upload).toHaveBeenCalledWith(
        Buffer.from('editor.png'),
        `${folder}/editor.png`,
        'image/png',
        { cacheControl: BLOG_IMAGE_CACHE_CONTROL },
      );

      expect(tx.blogPost.update).toHaveBeenCalledWith({
        where: { id: 'post-1' },
        data: {
          title: 'Tailor a CV',
          description: 'How to tailor a CV.',
          excerpt: 'A short guide.',
          body_markdown: STORED_BODY,
          cover_image_file: 'editor.png',
        },
      });
      expect(tx.blogImage.findMany).toHaveBeenCalledWith({
        where: { post_id: 'post-1' },
        select: { storage_key: true },
      });
      expect(tx.blogImage.deleteMany).toHaveBeenCalledWith({
        where: { post_id: 'post-1' },
      });
      expect(tx.blogImage.createMany).toHaveBeenCalledWith({
        data: [
          {
            post_id: 'post-1',
            file_name: 'editor.png',
            storage_key: `${STORAGE_BASE}${folder}/editor.png`,
            content_type: 'image/png',
            alt: 'The editor',
            width: 1440,
            height: 900,
            bytes: 1234,
          },
          {
            post_id: 'post-1',
            file_name: 'board.webp',
            storage_key: `${STORAGE_BASE}${folder}/board.webp`,
            content_type: 'image/webp',
            alt: 'The board',
            width: 1200,
            height: 800,
            bytes: 99,
          },
        ],
      });
      expect(logger.log).toHaveBeenCalledWith(
        'Updated blog post tailor-a-cv with 2 images',
      );
    });

    it('leaves the slug, the publish date and the report as they are', async () => {
      await update();

      const [{ data }] = tx.blogPost.update.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      for (const column of [
        'slug',
        'published_at',
        'report_markdown',
        'reported_at',
      ]) {
        expect(data).not.toHaveProperty(column);
      }
    });

    it('updates the post row first, then swaps the image rows, and deletes the old files after the commit', async () => {
      let committed = false;
      prisma.$transaction.mockImplementation(
        async (run: (client: typeof tx) => Promise<unknown>) => {
          const result = await run(tx);
          committed = true;
          return result;
        },
      );
      const deletedAfterCommit: boolean[] = [];
      storage.delete.mockImplementation(() => {
        deletedAfterCommit.push(committed);
        return Promise.resolve();
      });

      await update();

      const [postRow, read, removed, created] = [
        tx.blogPost.update,
        tx.blogImage.findMany,
        tx.blogImage.deleteMany,
        tx.blogImage.createMany,
      ].map((mock) => mock.mock.invocationCallOrder[0]);
      expect(storage.upload.mock.invocationCallOrder[1]).toBeLessThan(
        prisma.$transaction.mock.invocationCallOrder[0],
      );
      expect(postRow).toBeLessThan(read);
      expect(read).toBeLessThan(removed);
      expect(removed).toBeLessThan(created);
      expect(deletedPaths()).toEqual([
        `${OLD_FOLDER}/editor.png`,
        `${OLD_FOLDER}/shot.png`,
      ]);
      expect(deletedAfterCommit).toEqual([true, true]);
    });

    it("answers 400 for a post.slug other than the URL's, before reading or storing anything", async () => {
      const error = await service
        .update('another-post', post(), uploads())
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(
        "post.slug tailor-a-cv does not match the URL's another-post: a post's slug cannot change",
      );
      expect(prisma.blogPost.findUnique).not.toHaveBeenCalled();
      expect(storage.upload).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown slug, before storing anything', async () => {
      prisma.blogPost.findUnique.mockResolvedValue(null);

      await expect(update()).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.upload).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('answers 404 and deletes the new files when the post was deleted meanwhile', async () => {
      tx.blogPost.update.mockRejectedValue(prismaError('P2025'));

      await expect(update()).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.blogImage.findMany).not.toHaveBeenCalled();
      expect(deletedPaths()).toEqual(uploadedPaths());
    });

    it('deletes the new files, keeps the old ones and rethrows when the write fails', async () => {
      const failure = new Error('connection lost');
      tx.blogImage.createMany.mockRejectedValue(failure);

      await expect(update()).rejects.toBe(failure);
      expect(uploadedPaths()).toHaveLength(2);
      expect(deletedPaths()).toEqual(uploadedPaths());
    });

    it('deletes the files already stored when an upload fails, leaving the post and its old files', async () => {
      const failure = new InternalServerErrorException('upload failed');
      storage.upload
        .mockImplementationOnce((_buffer: Buffer, path: string) =>
          Promise.resolve({ path, url: `${STORAGE_BASE}${path}` }),
        )
        .mockRejectedValueOnce(failure);

      await expect(update()).rejects.toBe(failure);
      expect(deletedPaths()).toEqual([uploadedPaths()[0]]);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('keeps the update when an old file cannot be deleted', async () => {
      storage.delete.mockRejectedValue(new Error('storage down'));

      await expect(update()).resolves.toEqual({
        slug: 'tailor-a-cv',
        url: '/blog/tailor-a-cv',
      });
      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it.each(INVALID_POSTS)(
      'answers 400 for %s, before reading or storing anything',
      async (_case, input, files, message) => {
        const error = await service
          .update(input.slug, input, files)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toContain(message);
        expect(prisma.blogPost.findUnique).not.toHaveBeenCalled();
        expect(storage.upload).not.toHaveBeenCalled();
      },
    );
  });

  describe('list', () => {
    it('reads one page, newest first, with the total', async () => {
      prisma.blogPost.findMany
        .mockResolvedValueOnce([row('b'), row('a')])
        .mockResolvedValueOnce([
          { language: 'es' },
          { language: 'en' },
          { language: 'it' },
        ])
        .mockResolvedValueOnce([
          { slug: 'b', language: 'es' },
          { slug: 'b', language: 'en' },
          { slug: 'a', language: 'en' },
        ]);
      prisma.blogPost.count.mockResolvedValue(30);

      const result = await service.list(3, 12);

      expect(prisma.blogPost.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: { language: 'en' },
          orderBy: [{ published_at: 'desc' }, { id: 'desc' }],
          skip: 24,
          take: 12,
        }),
      );
      expect(prisma.blogPost.count).toHaveBeenCalledWith({
        where: { language: 'en' },
      });
      expect(prisma.blogPost.findMany).toHaveBeenNthCalledWith(2, {
        select: { language: true },
        distinct: ['language'],
      });
      expect(prisma.blogPost.findMany).toHaveBeenNthCalledWith(3, {
        where: { slug: { in: ['b', 'a'] } },
        select: { slug: true, language: true },
      });
      expect(result).toEqual({
        items: [
          {
            slug: 'b',
            title: 'Title b',
            description: 'Description b',
            excerpt: 'Excerpt b',
            coverImageUrl: '/blog/images/b/cover.webp',
            coverImageAlt: 'Cover',
            publishedAt: '2026-10-20T10:00:00.000Z',
            updatedAt: '2026-10-21T10:00:00.000Z',
            languages: ['en', 'es'],
          },
          expect.objectContaining({ slug: 'a', languages: ['en'] }),
        ],
        page: 3,
        pageSize: 12,
        total: 30,
        languagesWithPosts: ['en', 'es', 'it'],
      });
    });

    it('keeps the posts with every word in some field, any case, and counts them', async () => {
      prisma.blogPost.count.mockResolvedValue(3);

      const result = await service.list(2, 12, ['Resume', 'ats']);

      const anyField = (word: string) => ({
        OR: [
          { title: { contains: word, mode: 'insensitive' } },
          { description: { contains: word, mode: 'insensitive' } },
          { excerpt: { contains: word, mode: 'insensitive' } },
          { body_markdown: { contains: word, mode: 'insensitive' } },
        ],
      });
      const where = {
        language: 'en',
        AND: [anyField('Resume'), anyField('ats')],
      };
      expect(prisma.blogPost.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where, skip: 12, take: 12 }),
      );
      expect(prisma.blogPost.count).toHaveBeenCalledWith({ where });
      expect(result).toMatchObject({ page: 2, pageSize: 12, total: 3 });
    });

    it("lists the posts of a language, each showing its original's cover", async () => {
      prisma.blogPost.findMany
        .mockResolvedValueOnce([
          row('a', {
            title: 'Titulo a',
            cover_image_file: null,
            images: [],
            original: {
              cover_image_file: 'cover.webp',
              images: [{ file_name: 'cover.webp', alt: 'Cover' }],
            },
          }),
        ])
        .mockResolvedValueOnce([{ language: 'en' }, { language: 'es' }])
        .mockResolvedValueOnce([
          { slug: 'a', language: 'es' },
          { slug: 'a', language: 'en' },
        ]);
      prisma.blogPost.count.mockResolvedValue(1);

      const result = await service.list(1, 12, [], 'es');

      expect(prisma.blogPost.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ where: { language: 'es' } }),
      );
      expect(prisma.blogPost.count).toHaveBeenCalledWith({
        where: { language: 'es' },
      });
      expect(result.items).toEqual([
        expect.objectContaining({
          title: 'Titulo a',
          coverImageUrl: '/blog/images/a/cover.webp',
          coverImageAlt: 'Cover',
          languages: ['en', 'es'],
        }),
      ]);
      expect(result.languagesWithPosts).toEqual(['en', 'es']);
    });

    it('gives null cover fields to a post without a cover', async () => {
      prisma.blogPost.findMany.mockResolvedValue([
        row('a', { cover_image_file: null }),
      ]);

      const { items } = await service.list(1, 12);

      expect(items[0]).toMatchObject({
        coverImageUrl: null,
        coverImageAlt: null,
      });
    });
  });

  describe('get', () => {
    it('returns the post with its markdown and images', async () => {
      prisma.blogPost.findUnique.mockResolvedValue({
        ...row('a'),
        id: 'id-a',
        body_markdown: '![Cover](/blog/images/a/cover.webp)',
      });
      prisma.blogPost.findFirst
        .mockResolvedValueOnce({ slug: 'older', title: 'Older' })
        .mockResolvedValueOnce({ slug: 'newer', title: 'Newer' });

      await expect(service.get('a')).resolves.toEqual({
        slug: 'a',
        title: 'Title a',
        description: 'Description a',
        excerpt: 'Excerpt a',
        coverImageUrl: '/blog/images/a/cover.webp',
        coverImageAlt: 'Cover',
        publishedAt: '2026-10-20T10:00:00.000Z',
        updatedAt: '2026-10-21T10:00:00.000Z',
        languages: ['en'],
        bodyMarkdown: '![Cover](/blog/images/a/cover.webp)',
        images: [
          {
            url: '/blog/images/a/cover.webp',
            alt: 'Cover',
            width: 1440,
            height: 900,
          },
          {
            url: '/blog/images/a/shot.png',
            alt: 'Shot',
            width: 800,
            height: 600,
          },
        ],
        previous: { slug: 'older', title: 'Older' },
        next: { slug: 'newer', title: 'Newer' },
      });
      expect(prisma.blogPost.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { slug_language: { slug: 'a', language: 'en' } },
        }),
      );
    });

    it("returns the version in a language with its original's images and the languages of the slug", async () => {
      const original = {
        cover_image_file: 'cover.webp',
        images: [
          { file_name: 'cover.webp', alt: 'Cover', width: 1440, height: 900 },
        ],
      };
      prisma.blogPost.findUnique.mockResolvedValue({
        ...row('a', { cover_image_file: null, images: [], original }),
        id: 'id-es',
        body_markdown: 'Texto',
      });
      prisma.blogPost.findMany.mockResolvedValue([
        { slug: 'a', language: 'fr' },
        { slug: 'a', language: 'es' },
        { slug: 'a', language: 'en' },
      ]);

      const post = await service.get('a', 'es');

      expect(prisma.blogPost.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { slug_language: { slug: 'a', language: 'es' } },
        }),
      );
      expect(post).toMatchObject({
        coverImageUrl: '/blog/images/a/cover.webp',
        coverImageAlt: 'Cover',
        languages: ['en', 'es', 'fr'],
        bodyMarkdown: 'Texto',
        images: [
          {
            url: '/blog/images/a/cover.webp',
            alt: 'Cover',
            width: 1440,
            height: 900,
          },
        ],
      });
      expect(prisma.blogPost.findFirst).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({ language: 'es' }) as unknown,
        }),
      );
    });

    it('takes previous and next from the order newest first, ties by id', async () => {
      const at = new Date('2026-10-20T10:00:00.000Z');
      prisma.blogPost.findUnique.mockResolvedValue({
        ...row('a', { published_at: at }),
        id: 'id-a',
        body_markdown: 'Text',
      });

      await service.get('a');

      const select = { slug: true, title: true };
      expect(prisma.blogPost.findFirst).toHaveBeenNthCalledWith(1, {
        where: {
          language: 'en',
          OR: [
            { published_at: { lt: at } },
            { published_at: at, id: { lt: 'id-a' } },
          ],
        },
        orderBy: [{ published_at: 'desc' }, { id: 'desc' }],
        select,
      });
      expect(prisma.blogPost.findFirst).toHaveBeenNthCalledWith(2, {
        where: {
          language: 'en',
          OR: [
            { published_at: { gt: at } },
            { published_at: at, id: { gt: 'id-a' } },
          ],
        },
        orderBy: [{ published_at: 'asc' }, { id: 'asc' }],
        select,
      });
    });

    it('gives null previous and next to a post with no older or newer one', async () => {
      prisma.blogPost.findUnique.mockResolvedValue({
        ...row('only'),
        id: 'id-only',
        body_markdown: 'Text',
      });

      await expect(service.get('only')).resolves.toMatchObject({
        previous: null,
        next: null,
      });
    });

    it('answers 404 for an unknown slug', async () => {
      await expect(service.get('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('imageLocation', () => {
    const KEY = `${STORAGE_BASE}blog/a/id/cover.webp`;

    beforeEach(() => {
      prisma.blogImage.findFirst.mockResolvedValue({ storage_key: KEY });
    });

    it('looks the image up on its post', async () => {
      storage.getCacheableUrl.mockResolvedValue('https://signed.example.com/x');

      await service.imageLocation('a', 'cover.webp');

      expect(prisma.blogImage.findFirst).toHaveBeenCalledWith({
        where: {
          file_name: 'cover.webp',
          post: { slug: 'a', language: 'en' },
        },
        select: { storage_key: true },
      });
      expect(storage.getCacheableUrl).toHaveBeenCalledWith(KEY);
    });

    it('passes an absolute URL through', async () => {
      storage.getCacheableUrl.mockResolvedValue(
        'https://storage.googleapis.com/b/blog/a/cover.webp?X-Goog-Signature=1',
      );

      await expect(service.imageLocation('a', 'cover.webp')).resolves.toBe(
        'https://storage.googleapis.com/b/blog/a/cover.webp?X-Goog-Signature=1',
      );
    });

    it('puts a relative local URL under BACKEND_URL', async () => {
      storage.getCacheableUrl.mockResolvedValue('/static/blog/a/cover.webp');
      backendUrl = 'https://api.curri-ai.com/';

      await expect(service.imageLocation('a', 'cover.webp')).resolves.toBe(
        'https://api.curri-ai.com/static/blog/a/cover.webp',
      );
    });

    it('uses the local backend address when BACKEND_URL is unset', async () => {
      storage.getCacheableUrl.mockResolvedValue('/static/blog/a/cover.webp');

      await expect(service.imageLocation('a', 'cover.webp')).resolves.toBe(
        'http://localhost:3001/static/blog/a/cover.webp',
      );
    });

    it('answers 404 for an image not on that post', async () => {
      prisma.blogImage.findFirst.mockResolvedValue(null);

      await expect(
        service.imageLocation('a', 'other.png'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(storage.getCacheableUrl).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    const stored = (file: string) => ({
      storage_key: `${STORAGE_BASE}blog/a/id/${file}`,
    });

    it('deletes the post, then its stored files', async () => {
      prisma.blogPost.findUnique.mockResolvedValue({
        id: 'post-1',
        images: [stored('cover.webp'), stored('shot.png')],
      });

      await service.remove('a');

      expect(prisma.blogPost.delete).toHaveBeenCalledWith({
        where: { id: 'post-1' },
      });
      expect(storage.delete.mock.calls.map(([path]) => path)).toEqual([
        'blog/a/id/cover.webp',
        'blog/a/id/shot.png',
      ]);
      expect(prisma.blogPost.delete.mock.invocationCallOrder[0]).toBeLessThan(
        storage.delete.mock.invocationCallOrder[0],
      );
    });

    it('answers 404 for an unknown slug, or one deleted meanwhile', async () => {
      await expect(service.remove('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );

      prisma.blogPost.findUnique.mockResolvedValue({
        id: 'post-1',
        images: [],
      });
      prisma.blogPost.delete.mockRejectedValue(prismaError('P2025'));
      await expect(service.remove('a')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('keeps the post deleted when a file cannot be deleted', async () => {
      prisma.blogPost.findUnique.mockResolvedValue({
        id: 'post-1',
        images: [stored('cover.webp')],
      });
      storage.delete.mockRejectedValue(new Error('storage down'));

      await expect(service.remove('a')).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('blog post a'),
      );
    });
  });

  describe('putTranslation', () => {
    const ORIGINAL = {
      id: 'original-1',
      published_at: new Date('2026-10-20T10:00:00.000Z'),
      images: [{ file_name: 'cover.webp' }, { file_name: 'shot.png' }],
    };
    const translation = (body_markdown: string) => ({
      title: 'Como adaptar un CV',
      description: 'Adapta un CV a una oferta.',
      excerpt: 'Una guia corta.',
      body_markdown,
    });

    beforeEach(() => {
      prisma.blogPost.findUnique.mockResolvedValue(ORIGINAL);
    });

    it('creates or replaces the version, linked to the original, with its publish date', async () => {
      const body =
        'Texto\n\n![Captura](images/shot.png)\n\n![Portada](/blog/images/a/cover.webp)';

      await expect(
        service.putTranslation('a', 'es', translation(body)),
      ).resolves.toEqual({
        slug: 'a',
        language: 'es',
        url: 'https://curri-ai.com/es/blog/a',
      });

      expect(prisma.blogPost.findUnique).toHaveBeenCalledWith({
        where: { slug_language: { slug: 'a', language: 'en' } },
        select: {
          id: true,
          published_at: true,
          images: { select: { file_name: true } },
        },
      });
      const fields = {
        title: 'Como adaptar un CV',
        description: 'Adapta un CV a una oferta.',
        excerpt: 'Una guia corta.',
        body_markdown:
          'Texto\n\n![Captura](/blog/images/a/shot.png)\n\n![Portada](/blog/images/a/cover.webp)',
      };
      expect(prisma.blogPost.upsert).toHaveBeenCalledWith({
        where: { slug_language: { slug: 'a', language: 'es' } },
        create: {
          ...fields,
          slug: 'a',
          language: 'es',
          original_id: 'original-1',
          published_at: ORIGINAL.published_at,
        },
        update: fields,
      });
      expect(storage.upload).not.toHaveBeenCalled();
    });

    it('refuses English and anything but a site language, before reading', async () => {
      for (const language of ['en', 'xx', 'ES', '']) {
        await expect(
          service.putTranslation('a', language, translation('Texto')),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(prisma.blogPost.findUnique).not.toHaveBeenCalled();
      expect(prisma.blogPost.upsert).not.toHaveBeenCalled();
    });

    it('answers 404 without the English original, or when it is deleted meanwhile', async () => {
      prisma.blogPost.findUnique.mockResolvedValue(null);
      await expect(
        service.putTranslation('a', 'es', translation('Texto')),
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.blogPost.findUnique.mockResolvedValue(ORIGINAL);
      prisma.blogPost.upsert.mockRejectedValue(prismaError('P2003'));
      await expect(
        service.putTranslation('a', 'es', translation('Texto')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each([
      ['an image not in the original', '![x](images/other.png)', 'a/other.png'],
      [
        'a served image of the original that does not exist',
        '![x](/blog/images/a/other.png)',
        'a/other.png',
      ],
      [
        'a served image of another post',
        '![x](/blog/images/b/shot.png)',
        'b/shot.png',
      ],
      [
        'a reference definition',
        '[shot]: </blog/images/a/gone.png>',
        'a/gone.png',
      ],
    ])('answers 400 for %s', async (_name, body, listed) => {
      const error = (await service
        .putTranslation('a', 'es', translation(body))
        .catch((e: unknown) => e)) as BadRequestException;

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toContain(listed);
      expect(prisma.blogPost.upsert).not.toHaveBeenCalled();
    });

    it('answers 400 for an image link it cannot serve', async () => {
      const error = (await service
        .putTranslation('a', 'es', translation('![x](./images/shot.png)'))
        .catch((e: unknown) => e)) as BadRequestException;

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toContain('cannot serve: ./images/shot.png');
    });

    it('leaves code and text that only mention an image path as written', async () => {
      const body =
        'Usa `![x](/blog/images/zz/none.png)`\n\n```\n![x](/blog/images/zz/none.png)\n```';

      await service.putTranslation('a', 'es', translation(body));

      expect(prisma.blogPost.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('removeTranslation', () => {
    it('deletes the version of that language, never the original', async () => {
      await expect(
        service.removeTranslation('a', 'es'),
      ).resolves.toBeUndefined();

      expect(prisma.blogPost.deleteMany).toHaveBeenCalledWith({
        where: { slug: 'a', language: 'es' },
      });
    });

    it('answers 404 when there is none, and 400 for en or an unknown language', async () => {
      prisma.blogPost.deleteMany.mockResolvedValue({ count: 0 });
      await expect(service.removeTranslation('a', 'es')).rejects.toBeInstanceOf(
        NotFoundException,
      );

      prisma.blogPost.deleteMany.mockClear();
      for (const language of ['en', 'xx']) {
        await expect(
          service.removeTranslation('a', language),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(prisma.blogPost.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('missingTranslations', () => {
    it('lists the English posts missing a language, newest first, leaving out the complete ones', async () => {
      const all = ['es', 'pt', 'fr', 'de', 'it'].map((language) => ({
        language,
      }));
      prisma.blogPost.findMany.mockResolvedValue([
        { slug: 'new', translations: [{ language: 'fr' }, { language: 'es' }] },
        { slug: 'done', translations: all },
        { slug: 'old', translations: [] },
      ]);

      await expect(service.missingTranslations()).resolves.toEqual([
        { slug: 'new', missing: ['pt', 'de', 'it'] },
        { slug: 'old', missing: ['es', 'pt', 'fr', 'de', 'it'] },
      ]);
      expect(prisma.blogPost.findMany).toHaveBeenCalledWith({
        where: { language: 'en' },
        orderBy: [{ published_at: 'desc' }, { id: 'desc' }],
        select: { slug: true, translations: { select: { language: true } } },
      });
    });
  });
});
