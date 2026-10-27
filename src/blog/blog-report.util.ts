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

/** An http(s) URL: up to whitespace, a quote or an angle bracket. */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/g;

/** Punctuation that ends a sentence or a markdown link rather than the URL. */
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;

/** One line as HTML: escaped, its http(s) URLs made links. */
function lineToHtml(line: string): string {
  let html = '';
  let last = 0;
  for (const match of line.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    const start = match.index;
    html += escapeHtml(line.slice(last, start));
    html += `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
    last = start + url.length;
  }
  return html + escapeHtml(line.slice(last));
}

/**
 * The HTML version of a report: the text as written (no markdown
 * rendering), escaped, with clickable http(s) links, a paragraph per
 * blank-line-separated block and a line break per line.
 */
export function reportToHtml(markdown: string): string {
  const paragraphs = markdown
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map(
      (block) =>
        `<p style="margin:0 0 1em">${block.split('\n').map(lineToHtml).join('<br>\n')}</p>`,
    );
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">\n${paragraphs.join('\n')}\n</div>`;
}
