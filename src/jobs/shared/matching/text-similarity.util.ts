/**
 * Lightweight token overlap used by the domain and role-fit sub-scores.
 *
 * These two categories compare short, noisy free text ("FinTech" against a
 * candidate's employment history; "Engineering" against "Senior Software
 * Engineer"). Exact string equality is far too strict, and full semantic
 * similarity would mean an embedding call per job per category. Token overlap
 * with a prefix rule sits between the two: cheap, deterministic, and good
 * enough to separate a real domain match from an unrelated one.
 */

/**
 * Words carrying no domain or role signal. Left in, they inflate overlap
 * scores — nearly every job description contains "and", "the", "team".
 */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'but',
  'by',
  'for',
  'from',
  'has',
  'have',
  'in',
  'into',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'our',
  'the',
  'their',
  'this',
  'to',
  'was',
  'were',
  'will',
  'with',
  'we',
  'you',
  'your',
  'company',
  'inc',
  'llc',
  'ltd',
  'corp',
  'corporation',
  'group',
  'team',
  'teams',
  'work',
  'working',
  'role',
  'job',
  'position',
  'experience',
  'years',
  'year',
]);

/**
 * Shortest token kept, and the shortest prefix allowed to establish a fuzzy
 * match. Below four characters, prefix matching produces far more noise than
 * signal ("data" would match "date", "eng" would match "english").
 */
const MIN_TOKEN_LENGTH = 4;

/**
 * Short acronyms kept despite {@link MIN_TOKEN_LENGTH}. Without them a domain
 * of "AI" or a role of "QA" tokenizes to nothing and is scored as "no
 * requirement" (100) instead of as a requirement the candidate may lack. They
 * only ever match exactly: the prefix rule still needs four characters.
 */
const SHORT_TOKEN_ALLOWLIST = new Set([
  'ai',
  'ml',
  'qa',
  'ux',
  'ui',
  'hr',
  'bi',
  'ar',
  'vr',
  'iot',
  'b2b',
  'b2c',
  'crm',
  'erp',
  'seo',
  'sre',
  'nlp',
  'llm',
  'ehr',
  'emr',
  'cms',
  'gis',
]);

/**
 * Split free text into normalized, meaningful tokens.
 *
 * Lowercases, splits on any non-alphanumeric run, then drops stop words and
 * tokens shorter than {@link MIN_TOKEN_LENGTH} unless they are a known
 * acronym ({@link SHORT_TOKEN_ALLOWLIST}). Purely numeric tokens are dropped
 * too — years and headcounts are not domain signal.
 */
export function tokenize(text: string | null | undefined): string[] {
  if (typeof text !== 'string' || !text.trim()) return [];

  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (token) =>
        (token.length >= MIN_TOKEN_LENGTH ||
          SHORT_TOKEN_ALLOWLIST.has(token)) &&
        !STOP_WORDS.has(token) &&
        !/^\d+$/.test(token),
    );
}

/**
 * Whether two tokens refer to the same concept.
 *
 * Equal tokens match. Beyond that, one token being a prefix of the other
 * counts as a match, which is what makes "engineer"/"engineering" and
 * "design"/"designer" line up — the single most common shape of near-miss
 * between a job's `roleCategory` and a candidate's job title. The prefix must
 * itself be at least {@link MIN_TOKEN_LENGTH} characters, so the rule cannot
 * fire on short fragments.
 */
function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;

  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < MIN_TOKEN_LENGTH) return false;

  return longer.startsWith(shorter);
}

/**
 * Fraction of `requiredTokens` present in `candidateTokens`, as a 0-100 score.
 *
 * Scoring is deliberately asymmetric: it measures how much of what the *job*
 * asks for the candidate covers, and is unaffected by how much extra the
 * candidate brings. A candidate with a long, varied history is neither
 * rewarded nor punished for breadth.
 *
 * @returns 0 when either side has no usable tokens — callers decide whether an
 *          empty requirement should instead be treated as neutral
 */
export function tokenOverlapScore(
  requiredTokens: string[],
  candidateTokens: string[],
): number {
  if (!requiredTokens.length || !candidateTokens.length) return 0;

  const candidateSet = new Set(candidateTokens);

  const matchedCount = requiredTokens.filter(
    (required) =>
      candidateSet.has(required) ||
      candidateTokens.some((candidate) => tokensMatch(required, candidate)),
  ).length;

  return Math.round((matchedCount / requiredTokens.length) * 100);
}
