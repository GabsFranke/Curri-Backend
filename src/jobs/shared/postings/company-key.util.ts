/** Placeholder company of a listing without one, as compared. */
export const UNKNOWN_COMPANY = 'unknown company';

/**
 * Text lowercased, accents removed, every run of characters other than
 * letters, digits, `+` and `#` one space, trimmed.
 */
export function comparableText(text: unknown): string {
  return typeof text === 'string'
    ? text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
        .trim()
    : '';
}

/**
 * Legal-form words dropped from the end of a company key, as
 * {@link comparableText} writes them: a dotted form is spaced ("S.A.S." is
 * "s a s").
 */
const LEGAL_SUFFIXES = [
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'plc',
  'gmbh',
  'ag',
  'bv',
  'b v',
  'nv',
  'n v',
  'sa',
  's a',
  'sas',
  's a s',
  'srl',
  's r l',
  'sl',
  's l',
  'ltda',
  'pty',
  'group',
];

/** Company keys that name no company, so their postings are never stacked. */
const PLACEHOLDER_COMPANIES = new Set([
  UNKNOWN_COMPANY,
  'confidential',
  'confidencial',
  'empresa confidencial',
  'undisclosed',
]);

/**
 * The key that stacks a company's postings in the feed: its
 * {@link comparableText} (case, accents and punctuation ignored), then,
 * while it ends with a legal-form word after another word, without that
 * word ("EPAM Systems, Inc." and "EPAM Systems" share one key; a legal word
 * inside the name stays). Null (never stacked) for an empty key, for a
 * placeholder such as "Unknown Company" or "Confidential", and for a name
 * made only of legal-form words ("Inc.", "S.A.", "Group Inc"), which names
 * no company either.
 */
export function companyStackKey(company: string): string | null {
  const legalSuffix = (text: string) =>
    LEGAL_SUFFIXES.find((word) => text.endsWith(` ${word}`));
  let key = comparableText(company);
  for (let suffix = legalSuffix(key); suffix; suffix = legalSuffix(key)) {
    key = key.slice(0, -suffix.length - 1);
  }
  // What is left is only legal words when it is one legal form.
  return key === '' ||
    PLACEHOLDER_COMPANIES.has(key) ||
    LEGAL_SUFFIXES.includes(key)
    ? null
    : key;
}
