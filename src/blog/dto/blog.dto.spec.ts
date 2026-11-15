import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  BlogPostListQueryDto,
  BlogPostQueryDto,
  CreateBlogPostDto,
  PutBlogTranslationDto,
  blogSearchWords,
  parseBlogPostField,
} from './blog.dto';

const validPost = () => ({
  slug: 'how-to-tailor-a-cv',
  title: 'How to tailor a CV',
  description: 'Tailor a CV to a job in five minutes.',
  excerpt: 'A short guide.',
  bodyMarkdown: '# Tailoring\n\nPick the job first.',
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

  it('refuses an object too wide to transform, as the global pipe does', async () => {
    const wide = Object.fromEntries(
      Array.from({ length: 1001 }, (_, i) => [`k${i}`, 1]),
    );

    await expect(
      parseBlogPostField(JSON.stringify({ ...validPost(), ...wide })),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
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

  const query = (q: string) => plainToInstance(BlogPostListQueryDto, { q });

  it('trims q and drops it when blank', () => {
    expect(query('  cover letter 	').q).toBe('cover letter');
    expect(query('   ').q).toBeUndefined();
    expect(query('').q).toBeUndefined();
  });

  it('takes a q of up to 200 characters and 10 words', async () => {
    const words = (n: number) =>
      Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

    expect(await errors({ q: '   ' })).toEqual([]);
    expect(await errors({ q: 'x'.repeat(200) })).toEqual([]);
    expect(await errors({ q: ` ${'x'.repeat(200)} ` })).toEqual([]);
    expect(await errors({ q: 'x'.repeat(201) })).toEqual(['q']);
    expect(await errors({ q: words(10) })).toEqual([]);
    expect(await errors({ q: words(11) })).toEqual(['q']);
  });

  it('takes a site language, and refuses any other', async () => {
    expect(await errors({ language: 'es' })).toEqual([]);
    expect(await errors({ language: 'en' })).toEqual([]);
    expect(await errors({ language: 'xx' })).toEqual(['language']);
    expect(await errors({ language: 'ES' })).toEqual(['language']);
  });

  it('names the word limit in its message', async () => {
    const [error] = await validate(
      plainToInstance(BlogPostListQueryDto, { q: 'a b c d e f g h i j k' }),
    );

    expect(Object.values(error.constraints ?? {})).toContain(
      'q must have at most 10 words',
    );
  });
});

describe('blogSearchWords', () => {
  it('splits q on any whitespace, and gives no words without q', () => {
    expect(blogSearchWords('cover  letter	tips')).toEqual([
      'cover',
      'letter',
      'tips',
    ]);
    expect(blogSearchWords(undefined)).toEqual([]);
  });
});

describe('BlogPostQueryDto', () => {
  const errors = async (query: Record<string, string>) =>
    (await validate(plainToInstance(BlogPostQueryDto, query))).map(
      (error) => error.property,
    );

  it('takes a site language, and refuses any other', async () => {
    expect(await errors({})).toEqual([]);
    expect(await errors({ language: 'fr' })).toEqual([]);
    expect(await errors({ language: 'xx' })).toEqual(['language']);
  });
});

describe('PutBlogTranslationDto', () => {
  const valid = {
    title: 'Como adaptar un CV',
    description: 'Adapta un CV a una oferta.',
    excerpt: 'Una guia corta.',
    body_markdown: 'Elige primero el empleo.',
  };
  const errors = async (overrides: Record<string, unknown>) =>
    (
      await validate(
        plainToInstance(PutBlogTranslationDto, { ...valid, ...overrides }),
      )
    ).map((error) => error.property);

  it('takes the four fields with the original post limits', async () => {
    expect(await errors({})).toEqual([]);
    expect(await errors({ title: 't'.repeat(120) })).toEqual([]);
    expect(await errors({ title: 't'.repeat(121) })).toEqual(['title']);
    expect(await errors({ description: 'd'.repeat(301) })).toEqual([
      'description',
    ]);
    expect(await errors({ excerpt: 'e'.repeat(501) })).toEqual(['excerpt']);
    expect(await errors({ body_markdown: '' })).toEqual(['body_markdown']);
    expect(await errors({ body_markdown: 'b'.repeat(100_001) })).toEqual([
      'body_markdown',
    ]);
    expect(await errors({ title: '' })).toEqual(['title']);
  });
});
