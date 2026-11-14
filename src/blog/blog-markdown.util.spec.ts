import {
  blogImageUrl,
  blogPostUrl,
  blogTranslationUrl,
  rewriteBlogImageRefs,
  servedBlogImageRefs,
} from './blog-markdown.util';

describe('blog URLs', () => {
  it('builds the image and post paths of the contract', () => {
    expect(blogImageUrl('my-post', 'cover.webp')).toBe(
      '/blog/images/my-post/cover.webp',
    );
    expect(blogPostUrl('my-post')).toBe('/blog/my-post');
    expect(blogTranslationUrl('my-post', 'es')).toBe(
      'https://curri-ai.com/es/blog/my-post',
    );
  });
});

describe('rewriteBlogImageRefs', () => {
  const rewrite = (markdown: string) =>
    rewriteBlogImageRefs(markdown, 'my-post');

  it('rewrites image and link targets, with or without a title or angle brackets', () => {
    const { markdown, files } = rewrite(
      [
        '![The board](images/board.png)',
        '![Editor](images/editor.jpg "The CV editor")',
        '[Full size](images/board.png)',
        '![Spaced]( images/spaced.jpeg )',
        '![Angled](<images/angled.webp>)',
      ].join('\n'),
    );

    expect(markdown).toBe(
      [
        '![The board](/blog/images/my-post/board.png)',
        '![Editor](/blog/images/my-post/editor.jpg "The CV editor")',
        '[Full size](/blog/images/my-post/board.png)',
        '![Spaced]( /blog/images/my-post/spaced.jpeg )',
        '![Angled](</blog/images/my-post/angled.webp>)',
      ].join('\n'),
    );
    expect(files).toEqual([
      'board.png',
      'editor.jpg',
      'spaced.jpeg',
      'angled.webp',
    ]);
  });

  it('rewrites reference definitions', () => {
    const { markdown, files } = rewrite(
      '![Board][board]\n\n[board]: images/board.png "Board"\n  [two]: <images/two.png>',
    );

    expect(markdown).toBe(
      '![Board][board]\n\n[board]: /blog/images/my-post/board.png "Board"\n  [two]: </blog/images/my-post/two.png>',
    );
    expect(files).toEqual(['board.png', 'two.png']);
  });

  it('leaves text, other paths and code as written', () => {
    const markdown = [
      'Save it as images/board.png or ./images/board.png on your computer.',
      '![Remote](https://example.com/images/board.png)',
      '![Other](myimages/board.png)',
      'Write `![x](./images/board.png)` to show it.',
      '```markdown',
      '![x](images/board.png?v=1)',
      '```',
      '~~~',
      '[ref]: ./images/board.png',
      '~~~',
    ].join('\n');

    expect(rewrite(markdown)).toEqual({ markdown, files: [], unresolved: [] });
  });

  it('reports the images/ and ./images/ targets it cannot rewrite, leaving them as written', () => {
    const markdown = [
      '![Relative](./images/board.png)',
      '![Query](images/board.png?v=1)',
      '![Not an image](images/notes.txt)',
      '[Upper case](<images/Board.png>)',
      '![Served](images/served.png)',
      '[id]: ./images/ref.png "Ref"',
      '[id2]: images/ref.png#top',
    ].join('\n');

    const result = rewrite(markdown);

    expect(result.files).toEqual(['served.png']);
    expect(result.unresolved).toEqual([
      './images/board.png',
      'images/board.png?v=1',
      'images/notes.txt',
      'images/Board.png',
      './images/ref.png',
      'images/ref.png#top',
    ]);
    expect(result.markdown).toBe(
      markdown.replace('images/served.png', '/blog/images/my-post/served.png'),
    );
  });
});

describe('servedBlogImageRefs', () => {
  it('lists the served image targets of links, images and definitions, not those in code', () => {
    const refs = servedBlogImageRefs(
      [
        '![A](/blog/images/my-post/a.png)',
        '[B](</blog/images/other/b.webp> "t")',
        '[c]: /blog/images/my-post/c.jpg',
        'Plain /blog/images/my-post/text.png in text',
        '`![x](/blog/images/my-post/code.png)`',
        '```',
        '![x](/blog/images/my-post/fenced.png)',
        '```',
      ].join('\n'),
    );

    expect(refs).toEqual([
      { slug: 'my-post', file: 'a.png' },
      { slug: 'other', file: 'b.webp' },
      { slug: 'my-post', file: 'c.jpg' },
    ]);
  });

  it('keeps a query or fragment on the file, so it can be refused', () => {
    expect(servedBlogImageRefs('![A](/blog/images/p/a.png?v=1)')).toEqual([
      { slug: 'p', file: 'a.png?v=1' },
    ]);
  });
});
