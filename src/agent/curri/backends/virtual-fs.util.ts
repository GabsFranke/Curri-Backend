import { basename, posix } from 'path';
import type { GrepMatch, ReadResult } from 'deepagents';

const DEFAULT_READ_LIMIT = 500;

/** Path segments, or null when the path tries to leave the root. */
export function toSegments(path: string | null | undefined): string[] | null {
  const segments = (path ?? '').split('/').filter((s) => s !== '');
  return segments.some((s) => s === '.' || s === '..') ? null : segments;
}

/** One page of a text file, with the line fields the file tools read. */
export function paginateText(
  content: string,
  mimeType: string,
  offset = 0,
  limit = DEFAULT_READ_LIMIT,
): ReadResult {
  const start = Math.max(0, Math.floor(offset));
  const count = Math.max(0, Math.floor(limit));
  const lines = content.split('\n');
  const totalLines =
    lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  const selected = lines.slice(start, start + count);
  if (selected.length === 0 || start >= totalLines) {
    return { content: selected.join('\n'), mimeType };
  }
  const end = Math.min(start + selected.length, totalLines);
  return {
    content: selected.join('\n'),
    mimeType,
    totalLines,
    startLine: start + 1,
    endLine: end,
    nextOffset: end < totalLines ? end : undefined,
  };
}

/**
 * Glob match of a path relative to the search root. A pattern without a
 * slash also matches the file name, as `*.css` does in a plain grep filter.
 */
export function matchesGlob(relativePath: string, pattern: string): boolean {
  try {
    return (
      posix.matchesGlob(relativePath, pattern) ||
      (!pattern.includes('/') &&
        posix.matchesGlob(basename(relativePath), pattern))
    );
  } catch {
    return false;
  }
}

/** Literal-text matches of `pattern` in `content`, one per matching line. */
export function grepText(
  path: string,
  content: string,
  pattern: string,
): GrepMatch[] {
  const matches: GrepMatch[] = [];
  content.split('\n').forEach((text, index) => {
    if (text.includes(pattern)) {
      matches.push({ path, line: index + 1, text });
    }
  });
  return matches;
}
