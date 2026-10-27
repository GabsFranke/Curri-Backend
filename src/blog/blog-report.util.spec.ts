import { escapeHtml, reportToHtml } from './blog-report.util';

/** The paragraphs of the HTML, without the wrapper. */
const paragraphs = (html: string) =>
  [...html.matchAll(/<p style="margin:0 0 1em">([\s\S]*?)<\/p>/g)].map(
    (match) => match[1],
  );

describe('escapeHtml', () => {
  it('escapes the characters that are markup in HTML', () => {
    expect(escapeHtml(`<b>"Tom" & 'Jerry'</b>`)).toBe(
      '&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;',
    );
  });
});

describe('reportToHtml', () => {
  it('escapes the text, so markup in the report is shown, not run', () => {
    const html = reportToHtml('<script>alert("x")</script> & <img src=x>');

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(paragraphs(html)).toEqual([
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x&gt;',
    ]);
  });

  it('keeps paragraphs and line breaks', () => {
    const html = reportToHtml(
      '# Report\r\nPublished today.\r\n\r\n\r\n- one\n- two\n  \nEnd',
    );

    expect(paragraphs(html)).toEqual([
      '# Report<br>\nPublished today.',
      '- one<br>\n- two',
      'End',
    ]);
  });

  it('makes http(s) URLs links, leaving out the punctuation around them', () => {
    const [line] = paragraphs(
      reportToHtml(
        'See https://curri-ai.com/blog/a-post. Also [the list](https://curri-ai.com/blog?page=2&q=cv), <https://example.com/x>, and http://example.org!',
      ),
    );

    expect(line).toBe(
      'See <a href="https://curri-ai.com/blog/a-post">https://curri-ai.com/blog/a-post</a>. ' +
        'Also [the list](<a href="https://curri-ai.com/blog?page=2&amp;q=cv">https://curri-ai.com/blog?page=2&amp;q=cv</a>), ' +
        '&lt;<a href="https://example.com/x">https://example.com/x</a>&gt;, ' +
        'and <a href="http://example.org">http://example.org</a>!',
    );
  });

  it('links only http(s) URLs, and no quote can leave the href', () => {
    const [line] = paragraphs(
      reportToHtml(
        'javascript:alert(1) ftp://example.com https://example.com/"onmouseover="x',
      ),
    );

    expect(line).toBe(
      'javascript:alert(1) ftp://example.com ' +
        '<a href="https://example.com/">https://example.com/</a>&quot;onmouseover=&quot;x',
    );
  });
});
