import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  BlogPostListQueryDto,
  CreateBlogPostDto,
  parseBlogPostField,
} from './blog.dto';

const validPost = () => ({
  slug: 'how-to-tailor-a-cv',
  title: 'How to tailor a CV',
  description: 'Tailor a CV to a job in five minutes.',
  excerpt: 'A short guide.',
  bodyMarkdown: '# Tailoring\n\n![Editor](images/cover.webp)',
  coverImage: 'cover.webp',
  images: [{ file: 'cover.webp', alt: 'The editor', width: 1440, height: 900 }],
});

/** The messages of the 400 a field gets, or null when it is valid. */
async function rejection(field: unknown): Promise<string | null> {
  try {
    await parseBlogPostField(field);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return JSON.stringify((error as BadRequestException).getResponse());
  }
}

const withPost = (overrides: Record<string, unknown>) =>
  JSON.stringify({ ...validPost(), ...overrides });

const withImage = (overrides: Record<string, unknown>) =>
  withPost({ images: [{ ...validPost().images[0], ...overrides }] });

describe('parseBlogPostField', () => {
  it('returns a valid post as a CreateBlogPostDto', async () => {
    const post = await parseBlogPostField(JSON.stringify(validPost()));

    expect(post).toBeInstanceOf(CreateBlogPostDto);
    expect(post).toEqual(validPost());
  });

  it('accepts a post with no images and no cover', async () => {
    const { coverImage, images, ...post } = validPost();

    await expect(parseBlogPostField(JSON.stringify(post))).resolves.toEqual(
      post,
    );
  });

  it('rejects a missing field, invalid JSON and JSON that is not an object', async () => {
    for (const field of [undefined, '', '{', '[]', 'null', '"post"', '42']) {
      expect(await rejection(field)).not.toBeNull();
    }
  });

  it('rejects a missing or unknown property', async () => {
    const { title, ...noTitle } = validPost();

    expect(await rejection(JSON.stringify(noTitle))).toContain('title');
    expect(await rejection(withPost({ author: 'me' }))).toContain('author');
    expect(await rejection(withImage({ caption: 'x' }))).toContain('caption');
  });

  it('checks the slug: lowercase words and hyphens, at most 80 characters', async () => {
    for (const slug of ['a', 'how-to-2026', 'x'.repeat(80)]) {
      expect(await rejection(withPost({ slug }))).toBeNull();
    }
    for (const slug of [
      'How-To',
      '-how',
      'how-',
      'how--to',
      'how_to',
      'how/to',
      '',
      'x'.repeat(81),
    ]) {
      expect(await rejection(withPost({ slug }))).toContain('slug');
    }
  });

  it('rejects the reserved slug images, naming it', async () => {
    expect(await rejection(withPost({ slug: 'images' }))).toContain(
      'slug images is reserved',
    );
    expect(await rejection(withPost({ slug: 'images-of-cvs' }))).toBeNull();
  });

  it('caps the title at 120, the description at 300, and requires text', async () => {
    expect(await rejection(withPost({ title: 't'.repeat(120) }))).toBeNull();
    expect(await rejection(withPost({ title: 't'.repeat(121) }))).toContain(
      'title',
    );
    expect(
      await rejection(withPost({ description: 'd'.repeat(300) })),
    ).toBeNull();
    expect(
      await rejection(withPost({ description: 'd'.repeat(301) })),
    ).toContain('description');
    expect(await rejection(withPost({ excerpt: '' }))).toContain('excerpt');
    expect(await rejection(withPost({ bodyMarkdown: '' }))).toContain(
      'bodyMarkdown',
    );
  });

  it('checks image file names: png, jpeg or webp, no path separators', async () => {
    for (const file of ['a.png', 'shot-1.jpg', 'b_2.v2.jpeg', '3.webp']) {
      expect(
        await rejection(withImage({ file }).replace(/cover\.webp/g, file)),
      ).toBeNull();
    }
    for (const file of [
      '../cover.webp',
      'dir/cover.webp',
      'dir\\cover.webp',
      'Cover.webp',
      '.cover.webp',
      'cover.gif',
      'cover.svg',
      'cover',
      `${'x'.repeat(97)}.png`,
    ]) {
      expect(await rejection(withImage({ file }))).toContain('file');
    }
    expect(await rejection(withPost({ coverImage: '../x.png' }))).toContain(
      'coverImage',
    );
  });

  it('checks alt text and dimensions', async () => {
    expect(await rejection(withImage({ alt: '' }))).toContain('alt');
    expect(await rejection(withImage({ width: 0 }))).toContain('width');
    expect(await rejection(withImage({ width: 1.5 }))).toContain('width');
    expect(await rejection(withImage({ height: 10_001 }))).toContain('height');
  });

  it('allows at most 20 images, each file once', async () => {
    const images = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        file: `shot-${i}.png`,
        alt: `Shot ${i}`,
        width: 800,
        height: 600,
      }));

    expect(
      await rejection(
        withPost({ coverImage: 'shot-0.png', images: images(20) }),
      ),
    ).toBeNull();
    expect(
      await rejection(
        withPost({ coverImage: 'shot-0.png', images: images(21) }),
      ),
    ).toContain('images');
    const [first] = images(1);
    expect(
      await rejection(
        withPost({ coverImage: 'shot-0.png', images: [first, first] }),
      ),
    ).toContain('images');
  });
});

describe('BlogPostListQueryDto', () => {
  const errors = async (query: Record<string, string>) =>
    (await validate(plainToInstance(BlogPostListQueryDto, query))).map(
      (error) => error.property,
    );

  it('takes page and pageSize from the query string, pageSize at most 50', async () => {
    expect(await errors({})).toEqual([]);
    expect(await errors({ page: '3', pageSize: '50' })).toEqual([]);
    expect(await errors({ pageSize: '51' })).toEqual(['pageSize']);
    expect(await errors({ page: '0' })).toEqual(['page']);
    expect(await errors({ page: 'two' })).toEqual(['page']);
  });
});
