/** Dedupe key of a query: whitespace collapsed, trimmed, lowercased. */
export function queryKey(query: string): string {
  return query.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Search queries with whitespace collapsed and trimmed, blanks dropped, and
 * case-insensitive repeats removed (first occurrence kept).
 */
export function dedupeSearchQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of queries) {
    const query = raw.replace(/\s+/g, ' ').trim();
    const key = queryKey(query);
    if (query && !seen.has(key)) {
      seen.add(key);
      unique.push(query);
    }
  }
  return unique;
}
