import { Parser } from 'htmlparser2';

/** Elements that start and end a block of text (a paragraph, a list). */
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);

/** Table cells: their text is kept apart by a space. */
const CELL_TAGS = new Set(['td', 'th']);

/** List elements: inside a list item they start a nested list of lines. */
const LIST_TAGS = new Set(['dl', 'ol', 'ul']);

/** Elements whose content is never text to show. */
const SKIPPED_TAGS = new Set([
  'head',
  'noscript',
  'script',
  'style',
  'template',
]);

/**
 * Plain text of an HTML fragment (a provider's job description).
 *
 * Tags are removed and entities decoded. Each paragraph, heading or other
 * block is a line of its own with a blank line around it; each list item is
 * a line starting with "- " (no blank line between items), and blocks
 * inside it (`<li><p>...</p></li>`) stay on its line; `<br>` ends a line.
 * A table row is a line, its cells apart by a space. Whitespace inside a
 * line collapses to one space. Script, style and similar content is
 * dropped.
 */
export function htmlToText(html: string): string {
  if (typeof html !== 'string' || html.trim() === '') {
    return '';
  }

  const lines: string[] = [];
  let current = '';
  let blankBeforeNext = false;
  let skipDepth = 0;
  let listItemDepth = 0;

  const endLine = (): void => {
    const line = current.replace(/\s+/g, ' ').trim();
    current = '';
    if (line === '' || line === '-') {
      return;
    }
    if (blankBeforeNext && lines.length > 0) {
      lines.push('');
    }
    blankBeforeNext = false;
    lines.push(line);
  };
  const endBlock = (): void => {
    endLine();
    blankBeforeNext = true;
  };
  /** A block starts or ends: a new block, or a space inside a list item. */
  const blockBoundary = (name: string): void => {
    if (listItemDepth === 0) {
      endBlock();
    } else if (LIST_TAGS.has(name)) {
      endLine();
    } else {
      current += ' ';
    }
  };

  const parser = new Parser(
    {
      onopentag(name) {
        if (SKIPPED_TAGS.has(name)) {
          skipDepth += 1;
        } else if (name === 'br' || name === 'tr') {
          endLine();
        } else if (CELL_TAGS.has(name)) {
          current += ' ';
        } else if (name === 'li') {
          endLine();
          current = '- ';
          listItemDepth += 1;
        } else if (BLOCK_TAGS.has(name)) {
          blockBoundary(name);
        }
      },
      ontext(text) {
        if (skipDepth === 0) {
          current += text;
        }
      },
      onclosetag(name) {
        if (SKIPPED_TAGS.has(name)) {
          skipDepth = Math.max(0, skipDepth - 1);
        } else if (name === 'tr') {
          endLine();
        } else if (CELL_TAGS.has(name)) {
          current += ' ';
        } else if (name === 'li') {
          endLine();
          listItemDepth = Math.max(0, listItemDepth - 1);
        } else if (BLOCK_TAGS.has(name)) {
          blockBoundary(name);
        }
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  endLine();

  return lines.join('\n');
}
