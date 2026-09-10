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
 * The map is symmetric — "react" → "react.js" implies "react.js" → "react".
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
  rest: ['restful', 'rest api'],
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
};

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
 *   of fusing them — "ci/cd" becomes "ci cd", not "cicd"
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
 * Minimum length required on both sides before a substring match is allowed.
 * Guards against noise like "c" matching "css".
 *
 * Trade-off: genuinely short skill names ("go", "r", "c#") can therefore only
 * be matched exactly or via {@link SKILL_SYNONYMS}, never by substring. That is
 * intentional — two-character substrings match far too much to be useful.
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
 * matcher — `'javascript'.includes('java')` and `'digital'.includes('git')` are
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

/** A user skill paired with its precomputed lookup forms. */
interface IndexedUserSkill {
  index: number;
  original: string;
  normalized: string;
  canonical: string | undefined;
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
   * Match user skills against required skills using a multi-level strategy.
   * Within a single required skill, every level is tried in order before the
   * next one, so a weaker match on an earlier user skill can never shadow a
   * stronger match on a later one:
   *
   * 1. **Exact match**: case-insensitive comparison of normalized forms
   * 2. **Synonym match**: both sides resolve to the same canonical form
   * 3. **Word-boundary substring match**: one normalized form contains the other
   *    as a whole word (both sides at least {@link MIN_SUBSTRING_LENGTH} chars)
   *
   * Each user skill is consumed by at most one required skill, so duplicated
   * requirements cannot be satisfied by a single entry in the user's profile.
   *
   * Note that assignment stays greedy in required-skill order — this is not a
   * maximum bipartite matching. An earlier requirement can consume the only
   * user skill a later requirement could have reached, so a globally better
   * pairing is occasionally missed. That is an accepted trade-off: the greedy
   * pass is O(n·m) worst case and predictable, and the ambiguity only arises
   * when one profile entry plausibly satisfies two distinct requirements.
   *
   * @param userSkills - Skills from the user's profile inventory
   * @param requiredSkills - Skills required by the job posting
   * @returns SkillMatchResult with matched, missing, and score percentage
   *
   * @example
   * matchSkills(['React', 'TypeScript'], ['react.js', 'typescript', 'Python'])
   * → { matched: ['React', 'TypeScript'], missing: ['Python'], score: 67 }
   */
  matchSkills(
    userSkills: string[],
    requiredSkills: string[],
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

    const matched: string[] = [];
    const missing: string[] = [];
    const usedUserSkills = new Set<number>(); // Track which user skills were consumed

    /** First still-unconsumed index in a bucket, if any. */
    const firstUnused = (indices: number[] | undefined): number | undefined =>
      indices?.find((index) => !usedUserSkills.has(index));

    for (const requiredSkill of requiredSkills) {
      const normalizedRequired = this.normalizeSkill(requiredSkill);
      const requiredCanonical = this.getSynonymGroup(requiredSkill);

      // A requirement that normalizes to nothing can never be satisfied.
      if (!normalizedRequired) {
        missing.push(requiredSkill);
        continue;
      }

      // Level 1: Exact match (case-insensitive, normalized)
      let matchIndex = firstUnused(byNormalized.get(normalizedRequired));

      // Level 2: Synonym match — both sides resolve to the same canonical form
      if (matchIndex === undefined && requiredCanonical) {
        matchIndex = firstUnused(byCanonical.get(requiredCanonical));
      }

      // Level 3: Word-boundary substring match
      if (
        matchIndex === undefined &&
        normalizedRequired.length >= MIN_SUBSTRING_LENGTH
      ) {
        matchIndex = indexedUserSkills.find(
          (userSkill) =>
            !usedUserSkills.has(userSkill.index) &&
            userSkill.normalized.length >= MIN_SUBSTRING_LENGTH &&
            (containsAsWord(userSkill.normalized, normalizedRequired) ||
              containsAsWord(normalizedRequired, userSkill.normalized)),
        )?.index;
      }

      if (matchIndex === undefined) {
        missing.push(requiredSkill);
      } else {
        usedUserSkills.add(matchIndex);
        matched.push(indexedUserSkills[matchIndex].original);
      }
    }

    const total = requiredSkills.length;
    const score = Math.round((matched.length / total) * 100);

    return { matched, missing, score };
  }
}
