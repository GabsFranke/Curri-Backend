import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.interface';
import { SITE_LANGUAGES, type SiteLanguage } from '../users/site-languages';
import {
  blogImageUrl,
  blogPostUrl,
  blogTranslationUrl,
  rewriteBlogImageRefs,
  servedBlogImageRefs,
} from './blog-markdown.util';
import {
  BLOG_IMAGE_CONTENT_TYPES,
  BLOG_MAX_IMAGE_BYTES,
  BLOG_MAX_TOTAL_IMAGE_BYTES,
  type BlogImageInputDto,
  type BlogPostDetail,
  type BlogPostList,
  type BlogPostSummary,
  type CreateBlogPostDto,
  type MissingBlogTranslations,
  type PublishedBlogPost,
  type PublishedBlogTranslation,
  type PutBlogTranslationDto,
} from './dto/blog.dto';

/**
 * Cache-Control the storage serves an image with: its redirect URL is the
 * same all hour (`getCacheableUrl`), so the browser may keep it that long.
 */
export const BLOG_IMAGE_CACHE_CONTROL = 'public, max-age=3600';

/** The language posts are published in; the others translate them. */
const ORIGINAL_LANGUAGE: SiteLanguage = 'en';

/**
 * The columns of a post the list and the post's head need. A translation
 * has no images and no cover of its own: it shows its original's.
 */
const SUMMARY_SELECT = {
  slug: true,
  title: true,
  description: true,
  excerpt: true,
  cover_image_file: true,
  published_at: true,
  updated_at: true,
  images: { select: { file_name: true, alt: true } },
  original: {
    select: {
      cover_image_file: true,
      images: { select: { file_name: true, alt: true } },
    },
  },
} as const satisfies Prisma.BlogPostSelect;

type SummaryRow = Prisma.BlogPostGetPayload<{ select: typeof SUMMARY_SELECT }>;

/**
 * Newest first, ties by id: the one total order the list pages through and
 * a post's previous and next follow.
 */
const NEWEST_FIRST: Prisma.BlogPostOrderByWithRelationInput[] = [
  { published_at: 'desc' },
  { id: 'desc' },
];

/** The fields a search word is looked for in. */
const SEARCH_FIELDS = [
  'title',
  'description',
  'excerpt',
  'body_markdown',
] as const;

/**
 * Posts with every word in one of {@link SEARCH_FIELDS}, any case. A
 * scan with ILIKE: enough at blog scale, so no search index.
 */
function searchWhere(words: string[]): Prisma.BlogPostWhereInput {
  return {
    AND: words.map((word) => ({
      OR: SEARCH_FIELDS.map((field) => ({
        [field]: { contains: word, mode: 'insensitive' },
      })),
    })),
  };
}

/** A listed image and its uploaded file. */
interface UploadedImage {
  image: BlogImageInputDto;
  upload: Express.Multer.File;
}

/** The image rows of a post, each with the storage key its file got. */
function imageRows(
  images: UploadedImage[],
  storageKeys: string[],
): Prisma.BlogImageCreateWithoutPostInput[] {
  return images.map(({ image, upload }, index) => ({
    file_name: image.file,
    storage_key: storageKeys[index],
    content_type: upload.mimetype,
    alt: image.alt,
    width: image.width,
    height: image.height,
    bytes: upload.size,
  }));
}

/** Prisma's unique constraint violation. */
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/** Prisma's "record to update or delete does not exist". */
const isMissingRecord = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2025';

const postNotFound = (slug: string) =>
  new NotFoundException(`Blog post ${slug} not found`);

/**
 * The public blog: posts with their images, published, replaced and deleted
 * through the key-protected routes. Images live in the storage service;
 * the API points at them through `/blog/images/<slug>/<file>`, which
 * redirects to the stored file.
 */
@Injectable()
export class BlogService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * One page of the posts in `language`, or of those matching every search
   * word, with the languages each slug exists in and the languages that
   * have posts.
   */
  async list(
    page: number,
    pageSize: number,
    words: string[] = [],
    language: SiteLanguage = ORIGINAL_LANGUAGE,
  ): Promise<BlogPostList> {
    const where = {
      language,
      ...(words.length > 0 ? searchWhere(words) : {}),
    };
    const [posts, total, languagesWithPosts] = await Promise.all([
      this.prisma.blogPost.findMany({
        where,
        select: SUMMARY_SELECT,
        orderBy: NEWEST_FIRST,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.blogPost.count({ where }),
      this.prisma.blogPost.findMany({
        select: { language: true },
        distinct: ['language'],
      }),
    ]);
    const languagesBySlug = await this.languagesBySlug(
      posts.map((post) => post.slug),
    );
    return {
      items: posts.map((post) =>
        toSummary(post, languagesBySlug.get(post.slug) ?? [language]),
      ),
      page,
      pageSize,
      total,
      languagesWithPosts: sortLanguages(
        languagesWithPosts.map((row) => row.language),
      ),
    };
  }

  /** The `language` version of a post, 404 when it does not exist. */
  async get(
    slug: string,
    language: SiteLanguage = ORIGINAL_LANGUAGE,
  ): Promise<BlogPostDetail> {
    const post = await this.prisma.blogPost.findUnique({
      where: { slug_language: { slug, language } },
      select: {
        ...SUMMARY_SELECT,
        id: true,
        body_markdown: true,
        images: {
          select: { file_name: true, alt: true, width: true, height: true },
          orderBy: { file_name: 'asc' },
        },
        original: {
          select: {
            cover_image_file: true,
            images: {
              select: {
                file_name: true,
                alt: true,
                width: true,
                height: true,
              },
              orderBy: { file_name: 'asc' },
            },
          },
        },
      },
    });
    if (!post) {
      throw postNotFound(slug);
    }
    const at = post.published_at;
    const [previous, next, languagesBySlug] = await Promise.all([
      this.prisma.blogPost.findFirst({
        where: {
          language,
          OR: [
            { published_at: { lt: at } },
            { published_at: at, id: { lt: post.id } },
          ],
        },
        orderBy: NEWEST_FIRST,
        select: { slug: true, title: true },
      }),
      this.prisma.blogPost.findFirst({
        where: {
          language,
          OR: [
            { published_at: { gt: at } },
            { published_at: at, id: { gt: post.id } },
          ],
        },
        orderBy: [{ published_at: 'asc' }, { id: 'asc' }],
        select: { slug: true, title: true },
      }),
      this.languagesBySlug([slug]),
    ]);
    const images = (post.original ?? post).images;
    return {
      ...toSummary(post, languagesBySlug.get(slug) ?? [language]),
      bodyMarkdown: post.body_markdown,
      images: images.map((image) => ({
        url: blogImageUrl(post.slug, image.file_name),
        alt: image.alt,
        width: image.width,
        height: image.height,
      })),
      previous,
      next,
    };
  }

  /** For each slug, the languages it exists in, `en` first. */
  private async languagesBySlug(
    slugs: string[],
  ): Promise<Map<string, SiteLanguage[]>> {
    const rows = await this.prisma.blogPost.findMany({
      where: { slug: { in: slugs } },
      select: { slug: true, language: true },
    });
    const bySlug = new Map<string, string[]>();
    for (const { slug, language } of rows) {
      bySlug.set(slug, [...(bySlug.get(slug) ?? []), language]);
    }
    return new Map(
      [...bySlug].map(([slug, languages]) => [slug, sortLanguages(languages)]),
    );
  }

  /**
   * The absolute URL an image redirects to. Local storage gives a relative
   * `/static/...` URL, which is put under `BACKEND_URL`; signed cloud URLs
   * are absolute already.
   */
  async imageLocation(slug: string, file: string): Promise<string> {
    const image = await this.prisma.blogImage.findFirst({
      where: { file_name: file, post: { slug, language: ORIGINAL_LANGUAGE } },
      select: { storage_key: true },
    });
    if (!image) {
      throw new NotFoundException(`Blog image ${slug}/${file} not found`);
    }
    const url = await this.storage.getCacheableUrl(image.storage_key);
    if (!url.startsWith('/')) {
      return url;
    }
    const backendUrl = this.configService
      .get<string>('BACKEND_URL', 'http://localhost:3001')
      .replace(/\/+$/, '');
    return `${backendUrl}${url}`;
  }

  /**
   * Publishes a post: checks the uploads against `post.images`, stores each
   * image, then writes the post and its images in one transaction (a nested
   * create). When the write fails, the files just stored are deleted. They
   * go to a folder of their own (`blog/<slug>/<upload id>/`), so a publish
   * that loses a race for the slug cannot overwrite or delete the files of
   * the post that won it.
   */
  async create(
    post: CreateBlogPostDto,
    files: Express.Multer.File[],
  ): Promise<PublishedBlogPost> {
    const { images, markdown } = this.checkPost(post, files);

    const existing = await this.prisma.blogPost.findUnique({
      where: {
        slug_language: { slug: post.slug, language: ORIGINAL_LANGUAGE },
      },
      select: { id: true },
    });
    if (existing) {
      throw duplicateSlug(post.slug);
    }

    const storageKeys = await this.storeImages(post.slug, images);
    try {
      await this.prisma.blogPost.create({
        data: {
          slug: post.slug,
          title: post.title,
          description: post.description,
          excerpt: post.excerpt,
          body_markdown: markdown,
          cover_image_file: post.coverImage ?? null,
          images: { create: imageRows(images, storageKeys) },
        },
      });
    } catch (error) {
      await this.deleteFiles(storageKeys, post.slug);
      if (isUniqueViolation(error)) {
        throw duplicateSlug(post.slug);
      }
      throw error;
    }

    this.logger.log(
      `Published blog post ${post.slug} with ${images.length} images`,
    );
    return { slug: post.slug, url: blogPostUrl(post.slug) };
  }

  /**
   * Replaces a post, keeping its URL, `published_at` and the agent's stored
   * report (`report_markdown`, `reported_at`), which a delete and a new
   * publish would lose. Everything else comes from `post`, checked as
   * `create` checks it: every image is uploaded again, to a folder of its
   * own (`blog/<slug>/<upload id>/`), so the new files never overwrite the
   * live ones.
   *
   * In one transaction, the post row is updated first, then the old image
   * rows are read and deleted and the new ones written. Updating the row
   * first takes its row lock: a second update of the same post waits there
   * until this one commits, and then reads the rows this one wrote, so each
   * update deletes the files of exactly the rows it replaced and none are
   * left behind. When anything fails, the files just stored are deleted and
   * the old ones stay.
   *
   * The old files are deleted only after the commit: until then the post
   * still shows them, and a write that fails keeps them. A browser that
   * cached the 50-minute image redirect to an old file almost always cached
   * that file too (it may keep it an hour), so it shows the old image until
   * the redirect expires rather than a broken one.
   */
  async update(
    slug: string,
    post: CreateBlogPostDto,
    files: Express.Multer.File[],
  ): Promise<PublishedBlogPost> {
    if (post.slug !== slug) {
      throw new BadRequestException(
        `post.slug ${post.slug} does not match the URL's ${slug}: a post's slug cannot change`,
      );
    }
    const { images, markdown } = this.checkPost(post, files);

    const existing = await this.prisma.blogPost.findUnique({
      where: { slug_language: { slug, language: ORIGINAL_LANGUAGE } },
      select: { id: true },
    });
    if (!existing) {
      throw postNotFound(slug);
    }

    const storageKeys = await this.storeImages(slug, images);
    let replaced: string[];
    try {
      replaced = await this.prisma.$transaction(async (tx) => {
        await tx.blogPost.update({
          where: { id: existing.id },
          data: {
            title: post.title,
            description: post.description,
            excerpt: post.excerpt,
            body_markdown: markdown,
            cover_image_file: post.coverImage ?? null,
          },
        });
        const old = await tx.blogImage.findMany({
          where: { post_id: existing.id },
          select: { storage_key: true },
        });
        await tx.blogImage.deleteMany({ where: { post_id: existing.id } });
        await tx.blogImage.createMany({
          data: imageRows(images, storageKeys).map((row) => ({
            ...row,
            post_id: existing.id,
          })),
        });
        return old.map((image) => image.storage_key);
      });
    } catch (error) {
      await this.deleteFiles(storageKeys, slug);
      if (isMissingRecord(error)) {
        throw postNotFound(slug);
      }
      throw error;
    }

    await this.deleteFiles(replaced, slug);
    this.logger.log(`Updated blog post ${slug} with ${images.length} images`);
    return { slug, url: blogPostUrl(slug) };
  }

  /**
   * Deletes a post, its translations and image rows (cascade) and then its
   * stored files.
   */
  async remove(slug: string): Promise<void> {
    const post = await this.prisma.blogPost.findUnique({
      where: { slug_language: { slug, language: ORIGINAL_LANGUAGE } },
      select: { id: true, images: { select: { storage_key: true } } },
    });
    if (!post) {
      throw postNotFound(slug);
    }
    try {
      await this.prisma.blogPost.delete({ where: { id: post.id } });
    } catch (error) {
      if (isMissingRecord(error)) {
        throw postNotFound(slug);
      }
      throw error;
    }
    await this.deleteFiles(
      post.images.map((image) => image.storage_key),
      slug,
    );
    this.logger.log(`Deleted blog post ${slug}`);
  }

  /**
   * Creates or replaces the `language` version of the English post `slug`.
   * It has no images: its body links to the original's, checked as an
   * original's body is against its images, and it shows the original's cover
   * and `published_at`. The original is not touched.
   */
  async putTranslation(
    slug: string,
    language: string,
    translation: PutBlogTranslationDto,
  ): Promise<PublishedBlogTranslation> {
    const target = translationLanguage(language);
    const original = await this.prisma.blogPost.findUnique({
      where: { slug_language: { slug, language: ORIGINAL_LANGUAGE } },
      select: {
        id: true,
        published_at: true,
        images: { select: { file_name: true } },
      },
    });
    if (!original) {
      throw postNotFound(slug);
    }

    const body = rewriteBlogImageRefs(translation.body_markdown, slug);
    if (body.unresolved.length > 0) {
      throw new BadRequestException(
        `body_markdown links to images it cannot serve: ${body.unresolved.join(', ')}. Reference each image as images/<file> or /blog/images/${slug}/<file>, with <file> one of the original's images`,
      );
    }
    const served = new Set(original.images.map((image) => image.file_name));
    const unlisted = servedBlogImageRefs(body.markdown)
      .filter((ref) => ref.slug !== slug || !served.has(ref.file))
      .map((ref) => `${ref.slug}/${ref.file}`);
    if (unlisted.length > 0) {
      throw new BadRequestException(
        `body_markdown references images not in the original's images: ${unlisted.join(', ')}`,
      );
    }

    const fields = {
      title: translation.title,
      description: translation.description,
      excerpt: translation.excerpt,
      body_markdown: body.markdown,
    };
    try {
      await this.prisma.blogPost.upsert({
        where: { slug_language: { slug, language: target } },
        create: {
          ...fields,
          slug,
          language: target,
          original_id: original.id,
          published_at: original.published_at,
        },
        update: fields,
      });
    } catch (error) {
      // The foreign key to the original fails when it was deleted meanwhile.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2003'
      ) {
        throw postNotFound(slug);
      }
      throw error;
    }
    this.logger.log(`Published the ${target} translation of blog post ${slug}`);
    return { slug, language: target, url: blogTranslationUrl(slug, target) };
  }

  /** Deletes the `language` version of a post; the original stays. */
  async removeTranslation(slug: string, language: string): Promise<void> {
    const target = translationLanguage(language);
    const { count } = await this.prisma.blogPost.deleteMany({
      where: { slug, language: target },
    });
    if (count === 0) {
      throw new NotFoundException(
        `Blog post ${slug} has no ${target} translation`,
      );
    }
    this.logger.log(`Deleted the ${target} translation of blog post ${slug}`);
  }

  /** Every English post missing a translation, newest first, with those languages. */
  async missingTranslations(): Promise<MissingBlogTranslations[]> {
    const originals = await this.prisma.blogPost.findMany({
      where: { language: ORIGINAL_LANGUAGE },
      orderBy: NEWEST_FIRST,
      select: { slug: true, translations: { select: { language: true } } },
    });
    return originals.flatMap(({ slug, translations }) => {
      const have = new Set(translations.map((row) => row.language));
      const missing = SITE_LANGUAGES.filter(
        (language) => language !== ORIGINAL_LANGUAGE && !have.has(language),
      );
      return missing.length > 0 ? [{ slug, missing }] : [];
    });
  }

  /**
   * The checks `create` and `update` run before anything is stored. Returns
   * each listed image with its upload ({@link matchUploads}) and the body
   * with its image targets rewritten. Throws a 400 for a body that links to
   * an image it cannot serve or one not in `images`.
   */
  private checkPost(
    post: CreateBlogPostDto,
    files: Express.Multer.File[],
  ): { images: UploadedImage[]; markdown: string } {
    const images = this.matchUploads(post, files);
    const listed = new Set(images.map(({ image }) => image.file));
    const body = rewriteBlogImageRefs(post.bodyMarkdown, post.slug);
    if (body.unresolved.length > 0) {
      throw new BadRequestException(
        `bodyMarkdown links to images it cannot serve: ${body.unresolved.join(', ')}. Reference each image as images/<file>, with <file> one of images`,
      );
    }
    const unlisted = body.files.filter((file) => !listed.has(file));
    if (unlisted.length > 0) {
      throw new BadRequestException(
        `bodyMarkdown references images not in images: ${unlisted.join(', ')}`,
      );
    }
    return { images, markdown: body.markdown };
  }

  /**
   * Stores each image in a new folder (`blog/<slug>/<upload id>/`) and
   * returns their storage keys, in the order of `images`. When an upload
   * fails, the files already stored are deleted and the upload's error is
   * rethrown.
   */
  private async storeImages(
    slug: string,
    images: UploadedImage[],
  ): Promise<string[]> {
    const folder = `blog/${slug}/${randomUUID()}`;
    const storageKeys: string[] = [];
    try {
      for (const { image, upload } of images) {
        const stored = await this.storage.upload(
          upload.buffer,
          `${folder}/${image.file}`,
          upload.mimetype,
          { cacheControl: BLOG_IMAGE_CACHE_CONTROL },
        );
        storageKeys.push(stored.url);
      }
    } catch (error) {
      await this.deleteFiles(storageKeys, slug);
      throw error;
    }
    return storageKeys;
  }

  /**
   * Each listed image with its uploaded file, in the order of `images`.
   * Every upload must be a png, jpeg or webp of at most 5 MB listed in
   * `images`, all of them together at most 30 MB, every listed image
   * uploaded once, and `coverImage` one of them.
   */
  private matchUploads(
    post: CreateBlogPostDto,
    files: Express.Multer.File[],
  ): UploadedImage[] {
    const images = post.images ?? [];
    const listed = new Set(images.map((image) => image.file));
    const uploads = new Map<string, Express.Multer.File>();
    for (const file of files) {
      if (!listed.has(file.originalname)) {
        throw new BadRequestException(
          `Uploaded file ${file.originalname} is not in images`,
        );
      }
      if (uploads.has(file.originalname)) {
        throw new BadRequestException(
          `Uploaded file ${file.originalname} more than once`,
        );
      }
      if (!BLOG_IMAGE_CONTENT_TYPES.includes(file.mimetype)) {
        throw new BadRequestException(
          `Image ${file.originalname} must be png, jpeg or webp, not ${file.mimetype}`,
        );
      }
      if (file.size > BLOG_MAX_IMAGE_BYTES) {
        throw new BadRequestException(
          `Image ${file.originalname} is larger than 5 MB`,
        );
      }
      uploads.set(file.originalname, file);
    }
    const totalBytes = files.reduce((total, file) => total + file.size, 0);
    if (totalBytes > BLOG_MAX_TOTAL_IMAGE_BYTES) {
      throw new BadRequestException(
        `Images total ${(totalBytes / 1024 / 1024).toFixed(1)} MB; a post takes at most 30 MB of images`,
      );
    }

    if (post.coverImage != null && !listed.has(post.coverImage)) {
      throw new BadRequestException(
        `coverImage ${post.coverImage} is not in images`,
      );
    }
    const matched: UploadedImage[] = [];
    const missing: string[] = [];
    for (const image of images) {
      const upload = uploads.get(image.file);
      if (upload) {
        matched.push({ image, upload });
      } else {
        missing.push(image.file);
      }
    }
    if (missing.length > 0) {
      throw new BadRequestException(
        `Images not uploaded: ${missing.join(', ')}`,
      );
    }
    return matched;
  }

  /**
   * Deletes stored files; a failure is only logged, so it neither hides the
   * error being handled nor undoes a delete that already happened.
   */
  private async deleteFiles(storageKeys: string[], slug: string) {
    for (const storageKey of storageKeys) {
      try {
        await this.storage.delete(this.storage.getPathFromUrl(storageKey));
      } catch (error) {
        this.logger.warn(
          `Could not delete an image file of blog post ${slug}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}

const duplicateSlug = (slug: string) =>
  new ConflictException(`A blog post with slug ${slug} already exists`);

/** The site languages in `languages`, in SITE_LANGUAGES order (`en` first). */
function sortLanguages(languages: string[]): SiteLanguage[] {
  return SITE_LANGUAGES.filter((language) => languages.includes(language));
}

/** A language a post can be translated into: a site language but English. */
function translationLanguage(language: string): SiteLanguage {
  const found = SITE_LANGUAGES.find((site) => site === language);
  if (found === undefined || found === ORIGINAL_LANGUAGE) {
    throw new BadRequestException(
      `language must be one of ${SITE_LANGUAGES.filter((site) => site !== ORIGINAL_LANGUAGE).join(', ')}`,
    );
  }
  return found;
}

function toSummary(
  post: SummaryRow,
  languages: SiteLanguage[],
): BlogPostSummary {
  // A translation shows its original's cover.
  const source = post.original ?? post;
  const cover = source.cover_image_file;
  return {
    slug: post.slug,
    title: post.title,
    description: post.description,
    excerpt: post.excerpt,
    coverImageUrl: cover ? blogImageUrl(post.slug, cover) : null,
    coverImageAlt:
      source.images.find((image) => image.file_name === cover)?.alt ?? null,
    publishedAt: post.published_at.toISOString(),
    updatedAt: post.updated_at.toISOString(),
    languages,
  };
}
