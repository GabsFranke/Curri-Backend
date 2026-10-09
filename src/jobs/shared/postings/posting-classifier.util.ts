import type { Seniority } from '../../types/job-search.types';

/** Not preceded by a letter or digit (any script). */
const WORD_START = '(?<![\\p{L}\\p{N}])';

/** Not followed by a letter or digit (any script). */
const WORD_END = '(?![\\p{L}\\p{N}])';

/** Any of `words` (regex sources) as a whole word, case-insensitive. */
function wholeWords(words: readonly string[]): RegExp {
  return new RegExp(`${WORD_START}(?:${words.join('|')})${WORD_END}`, 'iu');
}

/**
 * A level numeral at the end of a title: a separate token that is the last
 * word, or the last word before punctuation ("Software Engineer III",
 * "Analyst I - Payments", "Engineer IV (Remote)"). Upper case only, so the
 * word "I" inside a sentence is not read as a level.
 */
function trailingNumeral(numerals: readonly string[]): RegExp {
  return new RegExp(
    `(?<=\\s)(?:${numerals.join('|')})(?=\\s*(?:$|[^\\p{L}\\p{N}\\s]))`,
    'u',
  );
}

/** Seniority rules in priority order; the first that matches wins. */
const SENIORITY_RULES: ReadonlyArray<[Seniority, RegExp[]]> = [
  ['intern', [wholeWords(['intern', 'internship', 'co-op', 'coop'])]],
  [
    'director',
    [
      wholeWords([
        'director',
        'head\\s+of',
        'vp',
        'vice\\s+president',
        'chief',
        'cto',
        'cio',
        'cpo',
      ]),
    ],
  ],
  [
    'lead',
    [wholeWords(['lead', 'staff', 'principal', 'architect', 'distinguished'])],
  ],
  [
    'senior',
    [
      wholeWords(['senior', 'sr\\.?', 'snr']),
      trailingNumeral(['III', 'IV', 'V']),
    ],
  ],
  [
    'entry',
    [
      wholeWords([
        'junior',
        'jr\\.?',
        'entry',
        'entry-level',
        'graduate',
        'new\\s+grad',
        'associate',
        'trainee',
        'apprentice',
      ]),
      trailingNumeral(['I']),
    ],
  ],
];

/**
 * Seniority of a posting from its title (contract 2.2). Whole words,
 * case-insensitive, first rule that matches wins:
 *
 * 1. `intern`: intern, internship, co-op, coop
 * 2. `director`: director, head of, vp, vice president, chief, cto, cio, cpo
 * 3. `lead`: lead, staff, principal, architect, distinguished
 * 4. `senior`: senior, sr, sr., snr, or a trailing level numeral III, IV, V
 * 5. `entry`: junior, jr, jr., entry, entry-level, graduate, new grad,
 *    associate, trainee, apprentice, or a trailing level numeral I
 * 6. `mid`: everything else (mid, intermediate, a trailing II, no keyword)
 *
 * So "Senior Staff Engineer" is `lead`, "Associate Director" is `director`
 * and "Internal Tools Engineer" is `mid` (no whole-word "intern").
 */
export function classifySeniority(title: string): Seniority {
  const text = typeof title === 'string' ? title : '';
  for (const [seniority, patterns] of SENIORITY_RULES) {
    if (patterns.some((pattern) => pattern.test(text))) {
      return seniority;
    }
  }
  return 'mid';
}

/** Largest years figure that counts; larger numbers are ignored. */
export const MAX_YEARS_EXPERIENCE = 30;

/**
 * A years figure: `5`, `5+`, `1.5`, or a range `3-5`, `3 - 5+`, `3 to 5`.
 * Group 1 is the (lower) number. Not part of a longer number.
 */
const YEARS_FIGURE =
  '(?<![\\d.])(\\d{1,2})(?:\\.\\d+)?\\s*\\+?(?:\\s*(?:[-\\u2013\\u2014]|to)\\s*\\d{1,2}(?:\\.\\d+)?\\s*\\+?)?';

/** `years`, `year`, `yrs`, `yr`, with an optional possessive apostrophe. */
const YEARS_WORD = `(?:years?|yrs?)(?:['\\u2019]|${WORD_END})`;

/** "experience", "experienced" or "exp" as a whole word. */
const EXPERIENCE_WORD = `${WORD_START}(?:experienced?|exp)${WORD_END}`;

/** A word in between: letters, apostrophes and hyphens only. */
const GAP_WORD = "[\\p{L}'\\u2019-]+";

/**
 * Years first, at most three words apart: "5+ years of experience", "3-5
 * years experience", "3 to 5 years of professional experience", "minimum of
 * 4 years' experience", "2+ yrs exp".
 */
const YEARS_THEN_EXPERIENCE = new RegExp(
  `${YEARS_FIGURE}\\s*${YEARS_WORD}(?:\\s+${GAP_WORD}){0,3}?\\s+${EXPERIENCE_WORD}`,
  'giu',
);

/**
 * Experience first, at most three words apart: "Experience: 3+ years",
 * "experience of at least 2 years", "experience (2-4 years)".
 */
const EXPERIENCE_THEN_YEARS = new RegExp(
  `${EXPERIENCE_WORD}(?:[\\s:(]+${GAP_WORD}){0,3}?[\\s:(]+${YEARS_FIGURE}\\s*${YEARS_WORD}`,
  'giu',
);

/**
 * The minimum years of experience a posting asks for (contract 2.2): the
 * smallest number in 0..{@link MAX_YEARS_EXPERIENCE} from phrases that tie a
 * number of years to the word experience (or exp) within a few words, in
 * either order. A range counts with its lower bound ("3-5 years" is 3) and a
 * decimal with its whole part. Numbers above 30 are ignored.
 *
 * @param text - Title and description of the posting
 * @returns The number, or null when no phrase matches
 */
export function extractMinYearsExperience(text: string): number | null {
  if (typeof text !== 'string' || text === '') {
    return null;
  }
  let smallest: number | null = null;
  for (const pattern of [YEARS_THEN_EXPERIENCE, EXPERIENCE_THEN_YEARS]) {
    for (const match of text.matchAll(pattern)) {
      const years = Number(match[1]);
      if (
        years <= MAX_YEARS_EXPERIENCE &&
        (smallest === null || years < smallest)
      ) {
        smallest = years;
      }
    }
  }
  return smallest;
}
