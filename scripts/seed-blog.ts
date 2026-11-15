/**
 * Seeds a local blog with 14 posts, for working on the blog's pages: two
 * posts the blog agent wrote (scripts/blog-seed/posts, as it published
 * them) and the twelve shorter ones of scripts/blog-seed/dev-posts.ts,
 * dated over two months, the newest two days ago. With 12 posts a page,
 * the list has two pages.
 *
 *   npm run seed:blog
 *
 * Each post is published through BlogService.create, as POST /blog/posts
 * publishes it: validated the same way, its images stored in the
 * configured storage. A post whose slug exists is skipped.
 *
 * Local only: it refuses to run with NODE_ENV=production, and the blog
 * agent's sandbox does not run it.
 */

import { NestFactory } from '@nestjs/core';
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { BlogService } from '../src/blog/blog.service';
import { parseBlogPostField } from '../src/blog/dto/blog.dto';
import { PrismaService } from '../src/database/prisma.service';
import { DEV_POSTS, type DevPost } from './blog-seed/dev-posts';

const SEED_DIR = path.join(__dirname, 'blog-seed');

/** The agent's posts, by folder in blog-seed/posts, and how old they read. */
const AGENT_POSTS = [
  { slug: 'how-to-tailor-resume-for-each-job-fast', daysAgo: 2 },
  { slug: 'how-to-tailor-your-resume-to-a-job-description', daysAgo: 9 },
];

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** A post to seed and the folder its images are in. */
type SeedPost = DevPost & { imageDir: string };

function agentPost(slug: string, daysAgo: number): SeedPost {
  const dir = path.join(SEED_DIR, 'posts', slug);
  const meta = JSON.parse(
    fs.readFileSync(path.join(dir, 'post.json'), 'utf8'),
  ) as Omit<DevPost, 'daysAgo' | 'bodyMarkdown'>;
  return {
    ...meta,
    coverImage: meta.coverImage ?? null,
    daysAgo,
    bodyMarkdown: fs.readFileSync(path.join(dir, 'post.md'), 'utf8'),
    imageDir: path.join(dir, 'images'),
  };
}

/** Publishes one post as POST /blog/posts does, then dates it. */
async function publish(
  blog: BlogService,
  prisma: PrismaService,
  post: SeedPost,
): Promise<void> {
  const uploads = await Promise.all(
    post.images.map(async (image) => {
      const buffer = fs.readFileSync(path.join(post.imageDir, image.file));
      const { width, height } = await sharp(buffer).metadata();
      const upload = {
        fieldname: 'images',
        originalname: image.file,
        mimetype:
          CONTENT_TYPES[path.extname(image.file).toLowerCase()] ??
          'application/octet-stream',
        size: buffer.length,
        buffer,
      } as Express.Multer.File;
      return { image: { ...image, width, height }, upload };
    }),
  );
  const dto = await parseBlogPostField(
    JSON.stringify({
      slug: post.slug,
      title: post.title,
      description: post.description,
      excerpt: post.excerpt,
      bodyMarkdown: post.bodyMarkdown,
      coverImage: post.coverImage,
      images: uploads.map(({ image }) => image),
    }),
  );
  await blog.create(
    dto,
    uploads.map(({ upload }) => upload),
  );
  // Never edited since: a post page shows "Updated" when the dates differ.
  const publishedAt = new Date(Date.now() - post.daysAgo * 24 * 60 * 60 * 1000);
  await prisma.blogPost.update({
    where: { slug_language: { slug: post.slug, language: 'en' } },
    data: { published_at: publishedAt, updated_at: publishedAt },
  });
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error(
      'Refusing to seed: NODE_ENV is production. seed:blog is for local blogs only.',
    );
    process.exitCode = 1;
    return;
  }

  const posts: SeedPost[] = [
    ...AGENT_POSTS.map(({ slug, daysAgo }) => agentPost(slug, daysAgo)),
    ...DEV_POSTS.map((post) => ({
      ...post,
      imageDir: path.join(SEED_DIR, 'images'),
    })),
  ];

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const blog = app.get(BlogService);
    const prisma = app.get(PrismaService);
    let published = 0;
    for (const post of posts) {
      const existing = await prisma.blogPost.findUnique({
        where: { slug_language: { slug: post.slug, language: 'en' } },
        select: { id: true },
      });
      if (existing) {
        console.log(`  skipped (exists): ${post.slug}`);
        continue;
      }
      await publish(blog, prisma, post);
      published += 1;
      console.log(`  published: ${post.slug}`);
    }
    console.log(
      `Done: ${published} published, ${posts.length - published} already there.`,
    );
  } finally {
    await app.close();
  }
}

// The app context leaves background timers running after close, so the
// process is ended explicitly, as generate-all-thumbnails.ts does.
main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
