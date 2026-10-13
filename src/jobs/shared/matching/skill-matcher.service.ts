import { Injectable } from '@nestjs/common';

/**
 * Result of matching user skills against job requirements.
 * Provides the matched and missing skills along with a percentage score.
 */
export interface SkillMatchResult {
  /** Skills that were successfully matched (original user skill names) */
  matched: string[];
  /** Required skills that could not be matched */
  missing: string[];
  /** Match score as a percentage (0-100), rounded to nearest integer */
  score: number;
}

/**
 * Synonym map for skill matching.
 * Each key is the canonical form; values are known synonyms.
 * The map is symmetric: "react" → "react.js" implies "react.js" → "react".
 * Extend this map to add new synonym groups as needed.
 */
export const SKILL_SYNONYMS: Record<string, string[]> = {
  react: ['react.js', 'reactjs'],
  'node.js': ['node', 'nodejs'],
  typescript: ['ts', 'type script'],
  javascript: ['js', 'ecmascript', 'es6', 'es2015'],
  kubernetes: ['k8s', 'kube'],
  postgresql: ['postgres', 'pg'],
  mongodb: ['mongo'],
  docker: ['docker.io', 'docker engine'],
  'amazon web services': ['aws', 'amazon aws'],
  'google cloud platform': ['gcp', 'google cloud'],
  'microsoft azure': ['azure', 'ms azure'],
  graphql: ['gql'],
  rest: ['restful', 'rest api', 'rest apis', 'restful api', 'restful apis'],
  'continuous integration': [
    'ci',
    'continuous integration/continuous deployment',
  ],
  'continuous deployment': ['cd', 'continuous delivery'],
  'github actions': ['gh actions', 'github workflows'],
  'machine learning': ['ml', 'ai/ml'],
  'artificial intelligence': ['ai'],
  'natural language processing': ['nlp'],
  // NOTE: 'tf' is deliberately NOT listed as a synonym. It is ambiguous between
  // TensorFlow and Terraform, and a wrong match is worse than a missed one here.
  tensorflow: ['tensor flow'],
  pytorch: ['torch'],
  'visual studio code': ['vs code', 'vscode'],
  'visual studio': ['vs', 'ms visual studio'],
  'c#': ['csharp', 'c sharp', 'dotnet'],
  'c++': ['cpp', 'cplusplus'],
  'objective-c': ['objc', 'obj-c', 'objective c'],
  sql: ['structured query language'],
  nosql: ['no sql', 'non-relational'],
  css: ['css3', 'cascading style sheets'],
  html: ['html5', 'hypertext markup language'],
  sass: ['scss'],
  'tailwind css': ['tailwind', 'tailwindcss'],
  // See the note on `tensorflow`: 'tf' is ambiguous and intentionally omitted.
  terraform: ['hashicorp terraform'],
  linux: ['unix', 'gnu/linux'],
  git: ['git version control'],
  vue: ['vue.js', 'vuejs'],
  'next.js': ['nextjs'],
  nestjs: ['nest.js'],
  express: ['express.js', 'expressjs'],
  'ruby on rails': ['rails', 'ror'],
  containers: ['container', 'containerization', 'containerisation'],
};

/**
 * Skills a candidate is credited with because a skill they list presupposes
 * them: a React developer writes JavaScript, HTML and CSS, and Django is
 * Python. Keys and values are canonical forms (see {@link SKILL_SYNONYMS}).
 * Implications are followed transitively ("next.js" implies "react", which
 * implies "javascript") and only in the stated direction: JavaScript does
 * not imply React.
 */
export const SKILL_IMPLICATIONS: Record<string, string[]> = {
  react: ['javascript', 'html', 'css'],
  'react native': ['javascript'],
  'next.js': ['react'],
  vue: ['javascript', 'html', 'css'],
  nuxt: ['vue'],
  angular: ['typescript', 'javascript', 'html', 'css'],
  svelte: ['javascript', 'html', 'css'],
  typescript: ['javascript'],
  'node.js': ['javascript'],
  express: ['node.js', 'rest'],
  nestjs: ['node.js', 'typescript', 'rest'],
  django: ['python'],
  fastapi: ['python', 'rest'],
  flask: ['python'],
  spring: ['java'],
  'spring boot': ['spring'],
  'ruby on rails': ['ruby'],
  laravel: ['php'],
  kubernetes: ['docker', 'containers'],
  docker: ['containers'],
  postgresql: ['sql'],
  mysql: ['sql'],
  mariadb: ['sql'],
  sqlite: ['sql'],
  sass: ['css'],
  'tailwind css': ['css'],
};

/** {@link SKILL_IMPLICATIONS} as a Map, so inherited keys never match. */
const IMPLICATIONS = new Map(Object.entries(SKILL_IMPLICATIONS));

/**
 * Pre-built reverse synonym lookup: maps every synonym to its canonical form.
 * Built once at module load from SKILL_SYNONYMS.
 */
function buildCanonicalMap(
  synonyms: Record<string, string[]>,
): Map<string, string> {
  const map = new Map<string, string>();

  for (const [canonical, alternates] of Object.entries(synonyms)) {
    const normalizedCanonical = normalizeForLookup(canonical);
    map.set(normalizedCanonical, canonical);

    for (const alt of alternates) {
      const normalizedAlt = normalizeForLookup(alt);
      // Only set if not already mapped (first canonical wins for shared synonyms)
      if (!map.has(normalizedAlt)) {
        map.set(normalizedAlt, canonical);
      }
    }
  }

  return map;
}

/**
 * Normalize a skill string for lookup/comparison:
 * - Lowercase
 * - Trim whitespace
 * - Replace special characters (anything but alphanumeric, underscore, dot,
 *   hash, plus sign, or space) with a space, so separators split words instead
 *   of fusing them: "ci/cd" becomes "ci cd", not "cicd"
 * - Collapse multiple whitespace to single space
 */
function normalizeForLookup(skill: string): string {
  return skill
    .trim()
    .toLowerCase()
    .replace(/[^\w\s.#+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pre-computed canonical lookup map. This is built once at import time
 * and shared across all service instances.
 */
const CANONICAL_MAP: Map<string, string> = buildCanonicalMap(SKILL_SYNONYMS);

/**
 * The key a skill is compared by: its canonical synonym-group name when it
 * has one ("Postgres" is "postgresql"), else its normalized form.
 */
export function canonicalSkillKey(skill: string): string {
  const normalized = normalizeForLookup(skill);
  return CANONICAL_MAP.get(normalized) ?? normalized;
}

/** Every skill implied, directly or transitively, by the given skill keys. */
function impliedSkillKeys(keys: string[]): Set<string> {
  const implied = new Set<string>();
  const pending = [...keys];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    for (const next of IMPLICATIONS.get(key) ?? []) {
      if (implied.has(next)) continue;
      implied.add(next);
      pending.push(next);
    }
  }
  return implied;
}

/**
 * Words that end a list of alternatives without naming one: "Celery or
 * similar task queues" accepts Celery, not a skill called "similar".
 */
const ALTERNATIVE_FILLER_WORDS = new Set([
  'similar',
  'equivalent',
  'other',
  'others',
  'etc',
  'comparable',
  'related',
]);

/**
 * The alternatives a requirement accepts, or [] when it names one skill.
 *
 * "Redux or Zustand" and "Kafka, RabbitMQ or SQS" list alternatives; so does
 * a parenthetical, where the outer text counts too ("State management (Redux
 * or Zustand)" accepts State management, Redux or Zustand). A requirement
 * without " or " or parentheses is never split, so "CI/CD" stays one skill.
 */
export function splitAlternatives(skill: string): string[] {
  const parts: string[] = [];
  let list = skill;

  const parenthetical = /^(.*?)\s*\((.*)\)\s*$/.exec(skill);
  if (parenthetical) {
    parts.push(parenthetical[1]);
    list = parenthetical[2];
  } else if (!/\s+or\s+/i.test(skill)) {
    return [];
  }

  parts.push(...list.split(/\s*,\s*|\s+or\s+/i));

  return parts
    .map((part) => part.trim())
    .filter(
      (part) =>
        part &&
        !ALTERNATIVE_FILLER_WORDS.has(normalizeForLookup(part).split(' ')[0]),
    );
}

/**
 * Minimum length required on both sides before a substring match is allowed.
 * Guards against noise like "c" matching "css".
 *
 * Trade-off: genuinely short skill names ("go", "r", "c#") can therefore only
 * be matched exactly or via {@link SKILL_SYNONYMS}, never by substring. That is
 * intentional: two-character substrings match far too much to be useful.
 */
const MIN_SUBSTRING_LENGTH = 3;

/**
 * Characters that count as "inside a word" for boundary detection.
 * Deliberately mirrors the character class preserved by {@link normalizeForLookup}
 * (which keeps `_`), so the two never disagree about what a word is.
 */
const WORD_CHAR = /\w/;

/**
 * Trailing text that is still treated as a word boundary: a version suffix
 * and/or a plural `s`, e.g. "python3", "java8", "apis", "microservices".
 * Matched against the *entire* remainder, so "javascript" (remainder "script")
 * is still rejected for the needle "java".
 */
const VERSION_OR_PLURAL_SUFFIX = /^\d*s?$/;

/**
 * Whether `needle` occurs inside `haystack` on word boundaries.
 *
 * Plain `String.includes` produces false positives that matter a lot for a skill
 * matcher: `'javascript'.includes('java')` and `'digital'.includes('git')` are
 * both true, which would credit a candidate with skills they never claimed.
 * Requiring a boundary on both sides keeps the useful cases ("aws lambda" ⊃
 * "aws", "node.js" ⊃ "node") and drops the rest.
 *
 * The right-hand side additionally tolerates a version/plural suffix, because
 * CVs spell the same skill as "Python" and "Python3", or "REST API" and
 * "REST APIs", and treating those as different skills loses real matches.
 *
 * @param haystack - normalized skill (see {@link normalizeForLookup})
 * @param needle - normalized skill to look for
 */
function containsAsWord(haystack: string, needle: string): boolean {
  if (!needle) return false;

  let from = 0;
  for (;;) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) return false;

    // `index === 0` must stay explicit: `haystack[-1]` is `undefined`, and
    // `/\w/.test(undefined)` stringifies to "undefined" and returns true,
    // which would silently reject every prefix match.
    const before = index === 0 ? '' : haystack[index - 1];
    const after = haystack.slice(index + needle.length);

    const leftIsBoundary = !WORD_CHAR.test(before);
    const rightIsBoundary =
      !WORD_CHAR.test(after.charAt(0)) || VERSION_OR_PLURAL_SUFFIX.test(after);

    if (leftIsBoundary && rightIsBoundary) return true;

    from = index + 1;
  }
}

/**
 * Version numbers after a space, one or more: " 3", " 8+", " 18", " 3.11",
 * " 2.x", " v5", as {@link normalizeForLookup} leaves them.
 */
const SPACED_VERSIONS = /^(?:\s+v?\d+(?:\.(?:\d+|x))*\+?)+$/;

/**
 * Whether `requirement` is `skill` plus only a version or plural suffix,
 * attached ("python3" or "apis" for "python" or "api") or as version
 * numbers after a space ("java 8+" or "node.js 18"), both normalized.
 */
function isVersionOrPluralOf(requirement: string, skill: string): boolean {
  if (!requirement.startsWith(skill)) return false;
  const rest = requirement.slice(skill.length);
  return VERSION_OR_PLURAL_SUFFIX.test(rest) || SPACED_VERSIONS.test(rest);
}

/** Options of {@link SkillMatcherService.matchSkills}. */
export interface MatchSkillsOptions {
  /**
   * When true, the substring pass no longer credits a requirement that
   * CONTAINS a profile skill as a whole word with more words around it:
   * "React Native" is not met by "React", "Embedded Linux" by "Linux", or
   * "AWS Certified Developer" by "AWS". A profile skill that contains the
   * requirement still matches ("AWS Lambda" meets "AWS"), and so does a
   * requirement that is the skill plus a version or plural suffix, attached
   * or spaced ("Python3" or "Python 3" from "Python", "Java 8+" from
   * "Java"). Default false: today's scorer is unchanged.
   */
  strictSubstring?: boolean;
}

/** A user skill paired with its precomputed lookup forms. */
interface IndexedUserSkill {
  index: number;
  original: string;
  normalized: string;
  canonical: string | undefined;
}

/** One accepted form of a requirement: the whole text or one alternative. */
interface RequirementForm {
  original: string;
  normalized: string;
  canonical: string | undefined;
}

/** A requirement being matched, and what satisfied it so far. */
interface RequirementSlot {
  skill: string;
  /** The requirement as written. */
  whole: RequirementForm;
  /** Its alternatives; empty when it names a single skill. */
  alternatives: RequirementForm[];
  /** The skill name credited for it, once matched. */
  match?: string;
}

/** Append `index` to the bucket for `key`, creating the bucket if needed. */
function addToBucket(
  buckets: Map<string, number[]>,
  key: string,
  index: number,
): void {
  const existing = buckets.get(key);
  if (existing) {
    existing.push(index);
  } else {
    buckets.set(key, [index]);
  }
}

@Injectable()
export class SkillMatcherService {
  /**
   * Normalize a skill string for comparison:
   * - Lowercase
   * - Trim whitespace
   * - Remove special characters except alphanumeric, dots, hashes, plus signs, and spaces
   * - Collapse multiple whitespace to single space
   */
  normalizeSkill(skill: string): string {
    return normalizeForLookup(skill);
  }

  /**
   * Get the canonical form of a skill name by looking up its synonym group.
   * Returns the canonical form if the skill is recognized (either as a canonical
   * or a synonym), or undefined if not found in the map.
   *
   * @example
   * getSynonymGroup('reactjs') → 'react'
   * getSynonymGroup('react') → 'react'
   * getSynonymGroup('quantum computing') → undefined
   */
  getSynonymGroup(skill: string): string | undefined {
    const normalized = normalizeForLookup(skill);
    return CANONICAL_MAP.get(normalized);
  }

  /**
   * Match user skills against required skills.
   *
   * Every requirement is tried in passes, and a later pass only sees the
   * requirements no earlier pass satisfied, so a strong match always claims a
   * user skill before a weak one can:
   *
   * 1. **Exact or synonym match** of the requirement as written:
   *    case-insensitive normalized equality, or both sides resolving to the
   *    same canonical form in {@link SKILL_SYNONYMS}
   * 2. **Exact or synonym match of an alternative**: "Redux or Zustand" is
   *    met by either (see {@link splitAlternatives})
   * 3. **Implied match**: a skill the user's skills presuppose
   *    ({@link SKILL_IMPLICATIONS}), credited under the requirement's name
   * 4. **Word-boundary substring match**: one normalized form contains the
   *    other as a whole word (both sides at least
   *    {@link MIN_SUBSTRING_LENGTH} chars)
   *
   * Each user skill is consumed by at most one requirement, so duplicated
   * requirements cannot be satisfied by a single entry in the user's profile.
   * An implied skill consumes nothing (React implies JavaScript, HTML and CSS
   * at once) but is credited once.
   *
   * Within a pass, assignment is greedy in required-skill order rather than a
   * maximum bipartite matching. That is an accepted trade-off: it is O(n·m)
   * worst case and predictable, and ambiguity only arises when one profile
   * entry plausibly satisfies two distinct requirements of the same strength.
   *
   * @param userSkills - Skills from the user's profile inventory
   * @param requiredSkills - Skills required by the job posting
   * @param options - see {@link MatchSkillsOptions}
   * @returns SkillMatchResult with matched, missing, and score percentage
   *
   * @example
   * matchSkills(['React', 'TypeScript'], ['react.js', 'typescript', 'Python'])
   * → { matched: ['React', 'TypeScript'], missing: ['Python'], score: 67 }
   */
  matchSkills(
    userSkills: string[],
    requiredSkills: string[],
    options: MatchSkillsOptions = {},
  ): SkillMatchResult {
    // Handle empty inputs
    if (!requiredSkills.length) {
      return {
        matched: [],
        missing: [],
        score: 100, // No requirements = perfect match
      };
    }

    if (!userSkills.length) {
      return {
        matched: [],
        missing: [...requiredSkills],
        score: 0,
      };
    }

    // Normalize user skills once, then index them so the exact and synonym
    // levels are amortized O(1) for distinct skills, instead of a full scan per
    // required skill. Buckets are not pruned as entries are consumed, so many
    // identically-named user skills degrade back toward a scan.
    const indexedUserSkills: IndexedUserSkill[] = userSkills.map(
      (skill, index) => ({
        index,
        original: skill,
        normalized: this.normalizeSkill(skill),
        canonical: this.getSynonymGroup(skill),
      }),
    );

    const byNormalized = new Map<string, number[]>();
    const byCanonical = new Map<string, number[]>();
    for (const userSkill of indexedUserSkills) {
      // A skill that normalizes to nothing (empty or punctuation-only) must not
      // become a bucket key, or it would exact-match a blank requirement.
      if (userSkill.normalized) {
        addToBucket(byNormalized, userSkill.normalized, userSkill.index);
      }
      if (userSkill.canonical) {
        addToBucket(byCanonical, userSkill.canonical, userSkill.index);
      }
    }

    const implied = impliedSkillKeys(userSkills.map(canonicalSkillKey));
    const usedUserSkills = new Set<number>(); // Track which user skills were consumed
    const usedImplied = new Set<string>();

    /** First still-unconsumed index in a bucket, if any. */
    const firstUnused = (indices: number[] | undefined): number | undefined =>
      indices?.find((index) => !usedUserSkills.has(index));

    /** Consume a user skill and return the name it is credited under. */
    const consume = (index: number | undefined): string | undefined => {
      if (index === undefined) return undefined;
      usedUserSkills.add(index);
      return indexedUserSkills[index].original;
    };

    const exactOrSynonym = (form: RequirementForm): string | undefined =>
      consume(
        firstUnused(byNormalized.get(form.normalized)) ??
          (form.canonical
            ? firstUnused(byCanonical.get(form.canonical))
            : undefined),
      );

    const impliedBy = (form: RequirementForm): string | undefined => {
      const key = form.canonical ?? form.normalized;
      if (!implied.has(key) || usedImplied.has(key)) return undefined;
      usedImplied.add(key);
      return form.original;
    };

    const substring = (form: RequirementForm): string | undefined => {
      if (form.normalized.length < MIN_SUBSTRING_LENGTH) return undefined;
      return consume(
        indexedUserSkills.find(
          (userSkill) =>
            !usedUserSkills.has(userSkill.index) &&
            userSkill.normalized.length >= MIN_SUBSTRING_LENGTH &&
            (containsAsWord(userSkill.normalized, form.normalized) ||
              (options.strictSubstring
                ? isVersionOrPluralOf(form.normalized, userSkill.normalized)
                : containsAsWord(form.normalized, userSkill.normalized))),
        )?.index,
      );
    };

    const slots: RequirementSlot[] = requiredSkills.map((skill) => ({
      skill,
      whole: this.toForm(skill),
      alternatives: splitAlternatives(skill).map((alternative) =>
        this.toForm(alternative),
      ),
    }));

    /** Run one pass over the still-unmatched requirements. */
    const pass = (
      formsOf: (slot: RequirementSlot) => RequirementForm[],
      attempt: (form: RequirementForm) => string | undefined,
    ): void => {
      for (const slot of slots) {
        if (slot.match !== undefined) continue;
        for (const form of formsOf(slot)) {
          // A form that normalizes to nothing can never be satisfied.
          if (!form.normalized) continue;
          slot.match = attempt(form);
          if (slot.match !== undefined) break;
        }
      }
    };

    pass((slot) => [slot.whole], exactOrSynonym);
    pass((slot) => slot.alternatives, exactOrSynonym);
    pass((slot) => [slot.whole, ...slot.alternatives], impliedBy);
    // A requirement with alternatives is substring-matched per alternative,
    // never as a whole: "Celery or similar" must not match a skill "similar".
    pass(
      (slot) => (slot.alternatives.length ? slot.alternatives : [slot.whole]),
      substring,
    );

    const matched: string[] = [];
    const missing: string[] = [];
    for (const slot of slots) {
      if (slot.match === undefined) {
        missing.push(slot.skill);
      } else {
        matched.push(slot.match);
      }
    }

    const total = requiredSkills.length;
    const score = Math.round((matched.length / total) * 100);

    return { matched, missing, score };
  }

  /** The lookup forms of one requirement or alternative. */
  private toForm(skill: string): RequirementForm {
    return {
      original: skill,
      normalized: this.normalizeSkill(skill),
      canonical: this.getSynonymGroup(skill),
    };
  }
}
