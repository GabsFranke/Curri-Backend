/**
 * The words of `text` for matching: accents dropped, lowercase, split on
 * anything but `a-z`, digits, `+` and `#` (so "C++" and "C#" stay words),
 * empty ones dropped.
 */
export function searchWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((word) => word !== '');
}

/**
 * Our search for sources that have none (a whole feed read at once): the
 * rule Himalayas and Careerjet apply on their side. A job matches
 * when every word of `query` ({@link searchWords}) matches a word of its
 * `title` or of one of its `tags`, in any order, in one of these ways:
 *
 * - the words are equal;
 * - they are equal once a final `s` is dropped from each one longer than
 *   3 letters ("developers" matches `developer`);
 * - the query word equals two adjacent words of the title, or of one tag,
 *   joined ("front end" and "front-end" match `frontend`, "full stack"
 *   matches `fullstack`);
 * - two adjacent query words, joined, equal a word of the title or of a
 *   tag: both count as matched (the query "front end" matches "Frontend",
 *   "full stack" matches "Fullstack").
 *
 * A blank query matches nothing.
 *
 * Computed as: every group of {@link queryWordAlternatives} shares a word
 * with the job's {@link matchWordSet}. The board index's search runs the
 * same test in SQL on the stored words, so the two cannot drift.
 */
export function matchesSearch(
  query: string,
  title: string,
  tags: readonly string[] = [],
): boolean {
  const groups = queryWordAlternatives(query);
  if (groups.length === 0) {
    return false;
  }
  const words = matchWordSet(title, tags);
  return groups.every((group) => group.some((word) => words.has(word)));
}

/**
 * Words too common to tie a job to a search ({@link searchWords} form):
 * articles, prepositions and conjunctions of the languages searches are
 * written in ("analista de datos" would keep "Ejecutivo de Ventas"), and
 * "remote" with its Spanish and Portuguese forms (how a job is done, not
 * what it is).
 */
const COMMON_WORDS: ReadonlySet<string> = new Set(
  [
    // English
    'a an and at by for from in of on or the to with',
    // Spanish
    'al con de del el en la las lo los o para por un una y',
    // Portuguese
    'com da das do dos e em na no um uma',
    // French
    'au aux des du et le les pour',
    // German
    'das der die fur im mit und von',
    // Italian
    'di il per',
    // How the job is done
    'remote remota remoto',
  ].flatMap((words) => words.split(' ')),
);

/**
 * Every word a search of several `queries` may match, for
 * {@link sharesSearchWord}: each alternative of each word of each query
 * ({@link queryWordAlternatives}) but the {@link COMMON_WORDS}. Empty when
 * no query has a word left.
 */
export function searchWordSet(queries: readonly string[]): Set<string> {
  return new Set(
    queries
      .flatMap((query) => queryWordAlternatives(query).flat())
      .filter((word) => !COMMON_WORDS.has(word)),
  );
}

/**
 * Whether `title` has at least one of `words` ({@link searchWordSet}),
 * each matched as {@link matchesSearch} matches a query word: the filter
 * on the answers of sources whose own search is loose (`looseSearch`:
 * Workable, Jobicy), which hides only the jobs that share no word with the
 * search ("frontend junior" keeps "Junior Accountant" and hides "Remote
 * Public Accountant for an Accounting Firm"). No words: nothing is shared.
 */
export function sharesSearchWord(
  title: string,
  words: ReadonlySet<string>,
): boolean {
  return [...matchWordSet(title)].some((word) => words.has(word));
}

/**
 * What each word of `query` ({@link searchWords}) may match, one group per
 * word, in order: the word, and its pair with the word before and with
 * the word after where they exist, each joined and without a final `s`
 * when longer than 3 letters ("front end": `[front, frontend]`,
 * `[end, frontend]`). A job matches the query when every group shares a
 * word with its {@link matchWordSet} ({@link matchesSearch}). Empty for a
 * query without words.
 */
export function queryWordAlternatives(query: string): string[][] {
  const wanted = searchWords(query);
  return wanted.map((word, index) => {
    const group = new Set([singular(word)]);
    if (index > 0) {
      group.add(singular(wanted[index - 1] + word));
    }
    if (index < wanted.length - 1) {
      group.add(singular(word + wanted[index + 1]));
    }
    return [...group];
  });
}

/**
 * The words a job offers to {@link matchesSearch}: per text (`title`,
 * then each of `tags`, never across texts), each of its
 * {@link searchWords} and each two adjacent ones joined, all without a
 * final `s` when longer than 3 letters. Every stored posting keeps those
 * of its title (`job_postings.search_words`).
 */
export function matchWordSet(
  title: string,
  tags: readonly string[] = [],
): Set<string> {
  const words = new Set<string>();
  for (const text of [title, ...tags]) {
    const parts = searchWords(text);
    parts.forEach((part, index) => {
      words.add(singular(part));
      if (index > 0) {
        words.add(singular(parts[index - 1] + part));
      }
    });
  }
  return words;
}

/** `word` without a final `s` when it is longer than 3 letters. */
function singular(word: string): string {
  return word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
}
