/**
 * Helpers for putting third-party text (job postings, and anything an LLM
 * derived from them) into a prompt.
 *
 * Job descriptions come from external boards, so they are attacker-controlled
 * input. Before any of it reaches a model it is cleaned and length-capped with
 * {@link sanitizeUntrustedText}, then fenced with {@link wrapUntrusted} so the
 * system prompt can tell the model to treat everything inside the fence as
 * data, not instructions.
 */

/**
 * C0 controls except tab (`\x09`) and newline (`\x0A`), plus DEL and the C1
 * block. Carriage returns are handled separately, before this runs.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x08\x0B-\x1F\x7F-\x9F]/g;

/** A tag name that is safe to interpolate into a pattern and a prompt. */
const TAG_NAME = /^[a-z][a-z0-9_]*$/i;

/**
 * Clean untrusted text for use in a prompt.
 *
 * Normalizes CRLF and lone CR to `\n`, strips control characters other than
 * `\n` and `\t`, collapses three or more consecutive newlines to two, trims,
 * and finally hard-caps the length at `maxLen` characters. A cut that would
 * split a surrogate pair drops the orphaned high surrogate instead.
 *
 * Non-string input yields `''`, so callers can pass provider fields directly.
 */
export function sanitizeUntrustedText(text: unknown, maxLen: number): string {
  if (typeof text !== 'string' || maxLen <= 0) return '';

  const cleaned = text
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length <= maxLen) return cleaned;

  let capped = cleaned.slice(0, maxLen);
  const last = capped.charCodeAt(capped.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) capped = capped.slice(0, -1);
  return capped.trimEnd();
}

/**
 * Fence untrusted text in `<tag>...</tag>`.
 *
 * Any opening or closing `tag` already inside the text (in any case, with
 * stray whitespace or attributes, closed with `>` or not) is rewritten to
 * `[tag]` / `[/tag]`, so the text cannot close the fence early and smuggle
 * instructions after it.
 *
 * @throws Error when `tag` is not a plain identifier (a programming error)
 */
export function wrapUntrusted(tag: string, text: string): string {
  if (!TAG_NAME.test(tag)) {
    throw new Error(`Invalid untrusted-text tag name: "${tag}"`);
  }

  const embeddedTag = new RegExp(`<\\s*(/?)\\s*${tag}\\b(?:[^<>]*>)?`, 'gi');
  const neutralized = text.replace(
    embeddedTag,
    (_match, slash: string) => `[${slash}${tag}]`,
  );

  return `<${tag}>\n${neutralized}\n</${tag}>`;
}
