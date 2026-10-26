import {
  blogImageUrl,
  blogPostUrl,
  rewriteBlogImageRefs,
} from './blog-markdown.util';

describe('blog URLs', () => {
  it('builds the image and post paths of the contract', () => {
    expect(blogImageUrl('my-post', 'cover.webp')).toBe(
      '/blog/images/my-post/cover.webp',
    );
    expect(blogPostUrl('my-post')).toBe('/blog/my-post');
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
      'Save it as images/board.png on your computer.',
      '![Remote](https://example.com/images/board.png)',
      '![Relative](./images/board.png)',
      '![Other](myimages/board.png)',
      '![Not an image](images/notes.txt)',
      '![Upper case](images/Board.png)',
      'Write `![x](images/board.png)` to show it.',
      '```markdown',
      '![x](images/board.png)',
      '```',
      '~~~',
      '[ref]: images/board.png',
      '~~~',
    ].join('\n');

    expect(rewrite(markdown)).toEqual({ markdown, files: [] });
  });
});
