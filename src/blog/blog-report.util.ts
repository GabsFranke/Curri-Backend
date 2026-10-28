import { Marked } from 'marked';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** Links that open a page or a mail: no `javascript:` or `data:` target. */
const SAFE_HREF = /^(https?:|mailto:)/i;

const CONTAINER_STYLE =
  "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2328;max-width:680px";
const BLOCKQUOTE_STYLE =
  'margin:0 0 1em;padding:0.5em 1em;border-left:4px solid #d0d7de;background:#f6f8fa;color:#424a53';

/**
 * Markdown as email HTML (GFM, so bare URLs are links too). The report
 * quotes text from the web, so nothing in it becomes markup of its own:
 * raw HTML is not parsed as HTML at all, so it is text and escaped as
 * text, a link to anything but http(s) or mailto is only its text, and an
 * image is a link to it (no remote image loads). Not parsing it matters:
 * an HTML token for an opening `<pre>`, `<code>`, `<kbd>` or `<script>`
 * makes marked emit the text after it unescaped, to the end of the report.
 */
const reportMarkdown = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    html() {
      return undefined;
    },
    tag() {
      return undefined;
    },
  },
  renderer: {
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      return SAFE_HREF.test(href)
        ? `<a href="${escapeHtml(href)}">${text}</a>`
        : text;
    },
    image({ href, text }) {
      const label = escapeHtml(text || href);
      return SAFE_HREF.test(href)
        ? `<a href="${escapeHtml(href)}">${label}</a>`
        : label;
    },
    blockquote({ tokens }) {
      return `<blockquote style="${BLOCKQUOTE_STYLE}">\n${this.parser.parse(tokens)}</blockquote>\n`;
    },
  },
});

/**
 * The HTML version of a report: its markdown rendered (headings, lists,
 * quotes, emphasis, links) in a container with inline styles, which is
 * what Gmail keeps.
 */
export function reportToHtml(markdown: string): string {
  const body = reportMarkdown.parse(markdown, { async: false });
  return `<div style="${CONTAINER_STYLE}">\n${body}</div>`;
}
