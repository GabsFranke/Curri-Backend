import type { Seniority } from '../../types/job-search.types';

/** Not preceded by a letter or digit (any script). */
const WORD_START = '(?<![\\p{L}\\p{N}])';

/** Not followed by a letter or digit (any script). */
const WORD_END = '(?![\\p{L}\\p{N}])';

/**
 * Text with every whitespace run as one space, trimmed. The patterns below
 * run on collapsed text only, so a literal space never meets a long run and
 * their backtracking stays linear on any input.
 */
function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Text without its accents: "Sênior" as "Senior", "Estagiário" as "Estagiario". */
function withoutAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

/** Any of `words` (regex sources) as a whole word, case-insensitive. */
function wholeWords(words: readonly string[], notFollowedBy = ''): RegExp {
  return new RegExp(
    `${WORD_START}(?:${words.join('|')})${WORD_END}${notFollowedBy}`,
    'iu',
  );
}

/**
 * A level numeral at the end of a title: a separate token that is the last
 * word, or the last word before punctuation ("Software Engineer III",
 * "Analyst I - Payments", "Engineer IV (Remote)"). Upper case only, so the
 * word "I" inside a sentence is not read as a level.
 */
function trailingNumeral(numerals: readonly string[]): RegExp {
  return new RegExp(
    `(?<= )(?:${numerals.join('|')})(?= ?(?:$|[^\\p{L}\\p{N} ]))`,
    'u',
  );
}

/** "staff" as a whole word. */
const STAFF = wholeWords(['staff']);

/** "staff" followed, within two words, by a tech or IC role word. */
const STAFF_TECH_ROLE = new RegExp(
  `${WORD_START}staff${WORD_END}(?:[^\\p{L}\\p{N}]+[\\p{L}\\p{N}]+){0,2}?[^\\p{L}\\p{N}]+(?:engineer|engineering|developer|scientist|architect|designer|researcher|programmer|sre|devops|data|software|backend|frontend|full[- ]?stack|platform|security|infrastructure|ml|machine|product|technical|technologist|analyst)${WORD_END}`,
  'iu',
);

/** Role nouns that make "staff" mean "regular staff", not the IC level. */
const NON_TECH_ROLE = wholeWords([
  'accountants?',
  'accounting',
  'auditors?',
  'audit',
  'nurses?',
  'nursing',
  'rn',
  'lpn',
  'cna',
  'writers?',
  'editors?',
  'reporters?',
  'journalists?',
  'photographers?',
  'attorneys?',
  'lawyers?',
  'paralegals?',
  'pharmacists?',
  'physicians?',
  'therapists?',
  'psychologists?',
  'counsell?ors?',
  'social\\s+workers?',
  'teachers?',
  'chefs?',
  'cooks?',
  'bookkeepers?',
  'tax',
  'assistants?',
  'clerks?',
  'caregivers?',
]);

/**
 * "staff" as the lead level: before a tech or IC role word ("Staff
 * Engineer", "Staff Data Scientist"), or in a title with no role noun that
 * points elsewhere ("Staff/ referente tecnico - AWS"). "Staff Accountant",
 * "Staff Nurse - ICU" and "Staff Writer" are not lead.
 */
function isStaffLevel(title: string): boolean {
  return (
    STAFF.test(title) &&
    (STAFF_TECH_ROLE.test(title) || !NON_TECH_ROLE.test(title))
  );
}

/** "senior", "sr", "sr." or "snr" as a whole word. */
const SENIOR = wholeWords(['senior', 'sr\\.?', 'snr']);

/** Semi Senior (LatAm's mid level, between Junior and Senior) and its short form. */
const SEMI_SENIOR = wholeWords(['semi[- ]?senior', 'semi[- ]?sr\\.?']);
const EVERY_SEMI_SENIOR = new RegExp(SEMI_SENIOR.source, 'giu');

/**
 * The title with each Semi Senior read as "semi": its "senior" is not the
 * senior level. A word stays in its place, so a level numeral before it is
 * still not trailing.
 */
function withoutSemiSenior(title: string): string {
  return title.replace(EVERY_SEMI_SENIOR, 'semi');
}

/** Seniority rules in priority order; the first that matches wins. */
const SENIORITY_RULES: ReadonlyArray<
  [Seniority, Array<(title: string) => boolean>]
> = [
  [
    'intern',
    [
      matches(
        wholeWords(
          [
            'intern',
            'internship',
            'co-op',
            'coop',
            'estagiari[oa]',
            'estagio',
            'pasante',
            'becari[oa]',
            'practicante',
            'stagiaire',
            'praktikant(?:in)?',
            'werkstudent(?:in)?',
          ],
          // "Internship Coordinator" runs the program, it is not one.
          '(?! (?:program|coordinator|manager|recruiter|specialist|director|lead|advisor|administrator|liaison)(?![\\p{L}\\p{N}]))',
        ),
      ),
    ],
  ],
  [
    'director',
    [
      matches(
        wholeWords([
          'directora?',
          'diretora?',
          'head\\s+of',
          'vp',
          'svp',
          'evp',
          'vice\\s+president',
          'chief',
          'ceo',
          'cfo',
          'coo',
          'cmo',
          'cto',
          'cio',
          'ciso',
          'cpo',
        ]),
      ),
    ],
  ],
  [
    'lead',
    [
      matches(
        wholeWords([
          'lead',
          'principal',
          'architect',
          'distinguished',
          'lider',
          'arquitet[oa]',
          'arquitect[oa]',
        ]),
      ),
      isStaffLevel,
    ],
  ],
  [
    'senior',
    [
      (title) => SENIOR.test(withoutSemiSenior(title)),
      matches(trailingNumeral(['III', 'IV', 'V'])),
    ],
  ],
  [
    // After senior: "Semi Senior / Senior" is senior, like "Junior / Senior".
    'mid',
    [matches(SEMI_SENIOR)],
  ],
  [
    'entry',
    [
      matches(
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
      ),
      matches(trailingNumeral(['I'])),
    ],
  ],
];

function matches(pattern: RegExp): (title: string) => boolean {
  return (title) => pattern.test(title);
}

/**
 * Seniority of a posting from its title (contract 2.2). Whole words,
 * case-insensitive and read without accents ("Sênior" is senior), first
 * rule that matches wins:
 *
 * 1. `intern`: intern, internship, co-op, coop, estagiario, estagio,
 *    pasante, becario, practicante, stagiaire, praktikant, werkstudent (not
 *    when followed by a program role: "Internship Coordinator",
 *    "Internship Program Manager")
 * 2. `director`: director, diretor, head of, vp, svp, evp, vice president,
 *    chief, ceo, cfo, coo, cmo, cto, cio, ciso, cpo
 * 3. `lead`: lead, principal, architect, distinguished, lider, arquiteto,
 *    arquitecto, and staff before a tech or IC role word or with no non-tech
 *    role noun in the title
 * 4. `senior`: senior, sr, sr., snr (not the one of a semi senior), or a
 *    trailing level numeral III, IV, V
 * 5. `mid`: semi senior, semi-senior, semisenior, semi sr
 * 6. `entry`: junior, jr, jr., entry, entry-level, graduate, new grad,
 *    associate, trainee, apprentice, or a trailing level numeral I
 * 7. `mid`: everything else (mid, intermediate, ssr, a trailing II, no
 *    keyword)
 *
 * Words with a feminine form (estagiaria, becaria, diretora, arquiteta...)
 * match in both. So "Senior Staff Engineer" is `lead`, "Associate Director"
 * is `director`, "Desarrollador Semi Senior / Senior" and "Senior Engineer
 * (React, SSR)" are `senior`, "Desarrollador Semi Senior", "Staff
 * Accountant" and "Internal Tools Engineer" are `mid`.
 */
export function classifySeniority(title: string): Seniority {
  const text = collapseWhitespace(
    withoutAccents(typeof title === 'string' ? title : ''),
  );
  for (const [seniority, rules] of SENIORITY_RULES) {
    if (rules.some((rule) => rule(text))) {
      return seniority;
    }
  }
  return 'mid';
}

/** Largest years figure that counts; larger numbers are ignored. */
export const MAX_YEARS_EXPERIENCE = 30;

/**
 * A years figure on collapsed text: `5`, `5+`, `1.5`, or a range `3-5`,
 * `3 - 5+`, `3 to 5`. Group 1 is the (lower) number. Not part of a longer
 * number. Each optional space sits next to a required token, so no two
 * optional quantifiers are adjacent.
 */
const YEARS_FIGURE =
  '(?<![\\d.])(\\d{1,2})(?:\\.\\d+)?\\+?(?:(?: ?[-\\u2013\\u2014] ?| to )\\d{1,2}(?:\\.\\d+)?\\+?)?';

/**
 * `years`, `year`, `yrs`, `yr`, with an optional possessive apostrophe, not
 * an age or a date ("18 years or older", "21 years of age", "16 years old",
 * "founded 25 years ago").
 */
const YEARS_WORD = `(?:years?|yrs?)(?:['\\u2019]|${WORD_END})(?! (?:or older|or over|of age|old|ago)${WORD_END})`;

/** "experience", "experienced" or "exp" as a whole word. */
const EXPERIENCE_WORD = `${WORD_START}(?:experienced?|exp)${WORD_END}`;

/** A word in between: letters, apostrophes and hyphens only. */
const GAP_WORD = "[\\p{L}'\\u2019-]+";

/**
 * Years first, at most three words apart (a word may end with a comma): "5+
 * years of experience", "3-5 years experience", "3 to 5 years of
 * professional experience", "minimum of 4 years' experience", "2+ yrs exp",
 * "2+ years of relevant, hands-on experience".
 */
const YEARS_THEN_EXPERIENCE = new RegExp(
  `${YEARS_FIGURE} ?${YEARS_WORD}(?: ${GAP_WORD},?){0,3}? ${EXPERIENCE_WORD}`,
  'giu',
);

/**
 * Experience first, at most three words apart: "Experience: 3+ years",
 * "experience of at least 2 years", "experience (2-4 years)".
 */
const EXPERIENCE_THEN_YEARS = new RegExp(
  `${EXPERIENCE_WORD}(?:(?: ?[:(] ?| )${GAP_WORD}){0,3}?(?: ?[:(] ?| )${YEARS_FIGURE} ?${YEARS_WORD}`,
  'giu',
);

/**
 * The company stating its own history right before a figure ("We have 25
 * years of experience", "We bring over 20 years", "Our team has more than
 * 15 years"): not a requirement. "We require 5 years" and "You have 5
 * years" still count.
 */
const COMPANY_VOICE_BEFORE = new RegExp(
  `${WORD_START}(?:we(?:['\\u2019]ve| have| bring| offer)|our (?:company|team|firm|agency|business|founders?|organi[sz]ation|people) (?:has|have|brings?|offers?))(?: (?:over|more than|nearly|almost|about|around|a combined|combined|collectively))* ?$`,
  'iu',
);

/** How far back {@link COMPANY_VOICE_BEFORE} looks, in chars. */
const COMPANY_VOICE_WINDOW = 80;

/**
 * The minimum years of experience a posting asks for (contract 2.2): the
 * smallest number in 0..{@link MAX_YEARS_EXPERIENCE} from phrases that tie a
 * number of years to the word experience (or exp) within a few words, in
 * either order. A range counts with its lower bound ("3-5 years" is 3) and a
 * decimal with its whole part. Numbers above 30, ages ("18 years or older")
 * and the company's own history ("We have 25 years of experience") are
 * ignored.
 *
 * Whitespace is collapsed first, which keeps the matching linear in the
 * length of the text (it runs on every upsert).
 *
 * @param text - Title and description of the posting
 * @returns The number, or null when no phrase matches
 */
export function extractMinYearsExperience(text: string): number | null {
  if (typeof text !== 'string' || text === '') {
    return null;
  }
  const flat = collapseWhitespace(text);
  let smallest: number | null = null;
  for (const pattern of [YEARS_THEN_EXPERIENCE, EXPERIENCE_THEN_YEARS]) {
    for (const match of flat.matchAll(pattern)) {
      const years = Number(match[1]);
      const before = flat.slice(
        Math.max(0, match.index - COMPANY_VOICE_WINDOW),
        match.index,
      );
      if (
        years <= MAX_YEARS_EXPERIENCE &&
        (smallest === null || years < smallest) &&
        !COMPANY_VOICE_BEFORE.test(before)
      ) {
        smallest = years;
      }
    }
  }
  return smallest;
}
