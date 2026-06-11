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
  tensorflow: ['tf'],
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
  terraform: ['tf', 'hashicorp terraform'],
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
 * - Remove special characters except alphanumeric, dots, hashes, plus signs, and spaces
 * - Collapse multiple whitespace to single space
 */
function normalizeForLookup(skill: string): string {
  return skill
    .trim()
    .toLowerCase()
    .replace(/[^\w\s.#+]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pre-computed canonical lookup map. This is built once at import time
 * and shared across all service instances.
 */
const CANONICAL_MAP: Map<string, string> = buildCanonicalMap(SKILL_SYNONYMS);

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
   * Match user skills against required skills using a multi-level strategy:
   * 1. **Exact match**: case-insensitive string comparison
   * 2. **Synonym match**: lookup via the predefined synonym map
   * 3. **Normalized substring match**: after removing special chars and collapsing whitespace,
   *    check if one normalized form contains the other
   *
   * Returns a SkillMatchResult with matched, missing, and score.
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

    // Normalize user skills and build lookup structures
    const normalizedUserSkills = userSkills.map((skill) => ({
      original: skill,
      normalized: this.normalizeSkill(skill),
      canonical: this.getSynonymGroup(skill),
    }));

    // Build sets for efficient lookup
    const normalizedUserSet = new Set(
      normalizedUserSkills.map((s) => s.normalized),
    );
    const canonicalUserSet = new Set(
      normalizedUserSkills
        .map((s) => s.canonical)
        .filter((c): c is string => c !== undefined),
    );

    const matched: string[] = [];
    const missing: string[] = [];
    const usedUserSkills = new Set<number>(); // Track which user skills were matched

    for (const requiredSkill of requiredSkills) {
      const normalizedRequired = this.normalizeSkill(requiredSkill);
      const requiredCanonical = this.getSynonymGroup(requiredSkill);
      let isMatched = false;

      for (let i = 0; i < normalizedUserSkills.length; i++) {
        if (usedUserSkills.has(i)) continue;

        const userSkill = normalizedUserSkills[i];

        // Level 1: Exact match (case-insensitive)
        if (userSkill.normalized === normalizedRequired) {
          matched.push(userSkill.original);
          usedUserSkills.add(i);
          isMatched = true;
          break;
        }

        // Level 2: Synonym match — both map to the same canonical form
        if (
          userSkill.canonical &&
          requiredCanonical &&
          userSkill.canonical === requiredCanonical
        ) {
          matched.push(userSkill.original);
          usedUserSkills.add(i);
          isMatched = true;
          break;
        }

        // Level 2 (extended): one is a synonym of the other's canonical
        if (
          userSkill.canonical &&
          CANONICAL_MAP.get(normalizedRequired) === userSkill.canonical
        ) {
          matched.push(userSkill.original);
          usedUserSkills.add(i);
          isMatched = true;
          break;
        }
        if (
          requiredCanonical &&
          CANONICAL_MAP.get(userSkill.normalized) === requiredCanonical
        ) {
          matched.push(userSkill.original);
          usedUserSkills.add(i);
          isMatched = true;
          break;
        }

        // Level 3: Normalized substring match — one contains the other
        if (
          userSkill.normalized.includes(normalizedRequired) ||
          normalizedRequired.includes(userSkill.normalized)
        ) {
          // Require at least 3 chars for substring match to avoid false positives
          if (
            userSkill.normalized.length >= 3 &&
            normalizedRequired.length >= 3
          ) {
            matched.push(userSkill.original);
            usedUserSkills.add(i);
            isMatched = true;
            break;
          }
        }
      }

      if (!isMatched) {
        missing.push(requiredSkill);
      }
    }

    const total = requiredSkills.length;
    const score = Math.round((matched.length / total) * 100);

    return { matched, missing, score };
  }
}
