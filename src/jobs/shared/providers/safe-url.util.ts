/**
 * A provider-supplied posting URL, trimmed, or `''` unless it is an absolute
 * `http:` or `https:` URL.
 *
 * Listing URLs are rendered as links and written onto CVs, so a
 * `javascript:` or `data:` URL from an upstream feed must never get through.
 */
export function httpUrlOrEmpty(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    return '';
  }
  const url = raw.trim();
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? url : '';
  } catch {
    return '';
  }
}

/** `url` (an http(s) URL) without its `utm_*` query parameters. */
export function withoutUtmParams(url: string): string {
  const parsed = new URL(url);
  for (const name of [...parsed.searchParams.keys()]) {
    if (name.toLowerCase().startsWith('utm_')) {
      parsed.searchParams.delete(name);
    }
  }
  return parsed.toString();
}
