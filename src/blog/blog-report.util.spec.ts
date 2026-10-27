import { escapeHtml, reportToHtml } from './blog-report.util';

describe('escapeHtml', () => {
  it('escapes the characters that are markup in HTML', () => {
    expect(escapeHtml(`<b>"Tom" & 'Jerry'</b>`)).toBe(
      '&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;',
    );
  });
});

describe('reportToHtml', () => {
  it('renders headings, lists, emphasis and paragraphs', () => {
    const html = reportToHtml(
      [
        '# Published',
        '## Draft replies',
        '### Reddit',
        '',
        'First line',
        'second line',
        '',
        '- one',
        '- **two**',
      ].join('\n'),
    );

    expect(html).toContain('<h1>Published</h1>');
    expect(html).toContain('<h2>Draft replies</h2>');
    expect(html).toContain('<h3>Reddit</h3>');
    expect(html).toContain('<p>First line<br>second line</p>');
    expect(html).toContain(
      '<ul>\n<li>one</li>\n<li><strong>two</strong></li>\n</ul>',
    );
  });

  it('sets a quote apart with a left border and padding', () => {
    const html = reportToHtml('> A reply to post\n> on two lines');

    const style = /<blockquote style="([^"]*)">/.exec(html)?.[1] ?? '';
    expect(style).toContain('border-left:4px solid');
    expect(style).toContain('padding:');
    expect(html).toContain('<p>A reply to post<br>on two lines</p>');
  });

  it('makes links and bare URLs clickable, leaving out the punctuation after them', () => {
    const html = reportToHtml(
      'See https://curri-ai.com/blog/a-post. Also [the list](https://curri-ai.com/blog?page=2&q=cv) or write to me@example.com',
    );

    expect(html).toContain(
      'See <a href="https://curri-ai.com/blog/a-post">https://curri-ai.com/blog/a-post</a>. ',
    );
    expect(html).toContain(
      '<a href="https://curri-ai.com/blog?page=2&amp;q=cv">the list</a>',
    );
    expect(html).toContain(
      '<a href="mailto:me@example.com">me@example.com</a>',
    );
  });

  it('shows raw HTML escaped, so the report cannot add markup', () => {
    const html = reportToHtml(
      '<script>alert("x")</script>\n\nInline <b>bold</b> and <img src=x onerror=alert(1)>',
    );

    expect(html).not.toMatch(/<script|<b>|<img/);
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain(
      'Inline &lt;b&gt;bold&lt;/b&gt; and &lt;img src=x onerror=alert(1)&gt;',
    );
  });

  it('keeps escaping the text after a quoted <kbd>, <code>, <pre> or <script>', () => {
    for (const tag of ['kbd', 'code', 'pre', 'script']) {
      const html = reportToHtml(
        `A quote: <${tag}>\n\nLater with <img src=//evil.example/t.png and a<b`,
      );

      expect(html).not.toMatch(/<img|<b|<kbd|<code|<pre|<script/);
      expect(html).toContain(`A quote: &lt;${tag}&gt;`);
      expect(html).toContain(
        'Later with &lt;img src=//evil.example/t.png and a&lt;b',
      );
    }
  });

  it('keeps only the text of a link that is not http(s) or mailto, and loads no image', () => {
    const html = reportToHtml(
      '[bad](javascript:alert(1)) ![shot](https://example.com/a.png) ![d](data:image/png;base64,AA)',
    );

    expect(html).not.toMatch(/javascript:|data:|<img/);
    expect(html).toContain(
      '<p>bad <a href="https://example.com/a.png">shot</a> d</p>',
    );
  });

  it('wraps the report in a container styled inline, for Gmail', () => {
    const html = reportToHtml('Text');

    expect(html).toMatch(/^<div style="[^"]*font-size:15px[^"]*">/);
    expect(html).toContain('max-width:680px');
    expect(html).toContain('<p>Text</p>');
    expect(html.endsWith('</div>')).toBe(true);
  });
});
