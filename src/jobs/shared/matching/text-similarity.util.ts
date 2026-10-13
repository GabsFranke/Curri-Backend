/**
 * Tokens of short, noisy free text (employers, role titles, experience
 * descriptions): the profile's domain keywords
 * (`UserMatchProfile.domainKeywords`), which the query builder reads.
 */

/**
 * Words carrying no domain or role signal. Left in, they inflate overlap
 * scores: nearly every job description contains "and", "the", "team".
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
 * too: years and headcounts are not domain signal.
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
