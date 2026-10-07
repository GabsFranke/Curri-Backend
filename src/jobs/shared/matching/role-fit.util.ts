/**
 * Role fit: does the job's kind of role and level suit the candidate?
 *
 * The extractor labels every job with one {@link RoleCategory} and a
 * {@link SeniorityLevel}. The candidate has neither field, so both are
 * inferred here from what the profile does hold: role titles (the strongest
 * signal, the current title most of all) and listed skills.
 */
import {
  RoleCategory,
  SENIORITY_LEVELS,
  SeniorityLevel,
  normalizeRoleCategory,
  normalizeSeniorityLevel,
} from '../types/job-requirements.types';
import { NO_REQUIREMENT_SCORE } from './matching.types';
import { canonicalSkillKey } from './skill-matcher.service';

/** What role fit knows about the candidate. */
export interface CandidateRole {
  /** Categories the candidate fits, with a strength from 0 to 100. */
  categories: Map<RoleCategory, number>;
  /** Inferred seniority, or null when the profile gives no clue. */
  level: SeniorityLevel | null;
}

/** The profile fields role fit reads. */
export interface CandidateRoleSource {
  currentRoleTitle: string | null;
  roleTitles: string[];
  skills: string[];
  yearsOfExperience: number;
}

/** Strength of a category named by the current role title. */
const CURRENT_TITLE_STRENGTH = 100;
/** Strength of a category named by an earlier role title. */
const PAST_TITLE_STRENGTH = 80;
/** Strength each listed skill adds to its category, up to the cap. */
const SKILL_STRENGTH_STEP = 40;
const SKILL_STRENGTH_CAP = 80;

/** Title wording per category, matched against the lowercased title. */
const TITLE_PATTERNS: Array<[RoleCategory, RegExp]> = [
  [
    'engineering_management',
    /\b(engineering manager|head of engineering|director of engineering|vp,? (of )?engineering|cto)\b/,
  ],
  ['product', /\bproduct (manager|owner|lead|management)\b/],
  ['fullstack', /\bfull[\s-]?stack\b/],
  [
    'frontend',
    /\bfront[\s-]?end\b|\bui (engineer|developer)\b|\bweb developer\b/,
  ],
  ['backend', /\bback[\s-]?end\b/],
  ['mobile', /\bmobile\b|\bios\b|\bandroid\b/],
  [
    'ml_ai',
    /\bmachine learning\b|\bml\b|\bai\b|\bdeep learning\b|\bdata scientist\b/,
  ],
  ['data', /\bdata\b|\banalytics\b|\banalyst\b/],
  [
    'devops_platform',
    /\bdevops\b|\bsre\b|\bsite reliability\b|\bplatform\b|\binfrastructure\b|\bcloud\b/,
  ],
  ['security', /\bsecurity\b|\bappsec\b|\bpenetration\b/],
  [
    'qa',
    /\bqa\b|\bquality assurance\b|\bsdet\b|\btest (engineer|automation)\b|\btester\b/,
  ],
  ['design', /\bdesigner\b|\bux\b/],
];

/** A management title describes the role on its own ("Product Manager, Platform"). */
const MANAGEMENT_CATEGORIES = new Set<RoleCategory>([
  'engineering_management',
  'product',
]);

/**
 * Skills that point at one category, by canonical key (see
 * {@link canonicalSkillKey}). Skills used across categories (Python,
 * JavaScript, TypeScript, Kotlin) are left out.
 */
const CATEGORY_SKILLS: Array<[RoleCategory, string[]]> = [
  [
    'frontend',
    [
      'react',
      'vue',
      'angular',
      'svelte',
      'next.js',
      'nuxt',
      'html',
      'css',
      'sass',
      'tailwind css',
      'redux',
      'zustand',
      'storybook',
      'webpack',
      'vite',
    ],
  ],
  [
    'backend',
    [
      'node.js',
      'nestjs',
      'express',
      'django',
      'flask',
      'fastapi',
      'spring',
      'spring boot',
      'ruby on rails',
      'laravel',
      'php',
      'java',
      'go',
      'c#',
      'graphql',
      'rest',
      'grpc',
      'microservices',
      'postgresql',
      'mysql',
      'mongodb',
      'redis',
      'kafka',
      'rabbitmq',
      'elixir',
    ],
  ],
  [
    'mobile',
    ['react native', 'flutter', 'swift', 'swiftui', 'objective-c', 'xcode'],
  ],
  [
    'data',
    [
      'sql',
      'spark',
      'apache spark',
      'airflow',
      'dbt',
      'pandas',
      'snowflake',
      'bigquery',
      'tableau',
      'power bi',
      'etl',
      'looker',
      'databricks',
    ],
  ],
  [
    'ml_ai',
    [
      'machine learning',
      'deep learning',
      'pytorch',
      'tensorflow',
      'keras',
      'scikit-learn',
      'natural language processing',
      'computer vision',
      'llm',
    ],
  ],
  [
    'devops_platform',
    [
      'docker',
      'kubernetes',
      'terraform',
      'ansible',
      'jenkins',
      'helm',
      'amazon web services',
      'google cloud platform',
      'microsoft azure',
      'github actions',
      'prometheus',
      'grafana',
    ],
  ],
  ['security', ['owasp', 'penetration testing', 'siem', 'cybersecurity']],
  ['qa', ['selenium', 'cypress', 'playwright', 'appium', 'test automation']],
  ['design', ['figma', 'sketch', 'adobe xd', 'user research', 'prototyping']],
];

const SKILL_CATEGORIES = new Map<string, RoleCategory>(
  CATEGORY_SKILLS.flatMap(([category, skills]) =>
    skills.map((skill): [string, RoleCategory] => [skill, category]),
  ),
);

/**
 * How well a candidate of one category fits a job of another, 0 to 1.
 * Absent pairs are unrelated (0). Full stack covers frontend and backend
 * work better than the reverse.
 */
const AFFINITY = new Map<string, number>();
const relate = (
  a: RoleCategory,
  b: RoleCategory,
  aToB: number,
  bToA = aToB,
): void => {
  AFFINITY.set(`${a}>${b}`, aToB);
  AFFINITY.set(`${b}>${a}`, bToA);
};
relate('fullstack', 'frontend', 0.8, 0.6);
relate('fullstack', 'backend', 0.8, 0.6);
relate('frontend', 'mobile', 0.5);
relate('frontend', 'design', 0.3);
relate('backend', 'devops_platform', 0.5);
relate('backend', 'data', 0.4);
relate('data', 'ml_ai', 0.6);
relate('devops_platform', 'security', 0.5);
relate('qa', 'frontend', 0.3);
relate('qa', 'backend', 0.3);
relate('qa', 'fullstack', 0.3);
relate('product', 'engineering_management', 0.4);
relate('product', 'design', 0.3);

function affinity(candidate: RoleCategory, job: RoleCategory): number {
  return candidate === job ? 1 : (AFFINITY.get(`${candidate}>${job}`) ?? 0);
}

/** Categories a role title names. */
function titleCategories(title: string): RoleCategory[] {
  const lower = title.toLowerCase();
  const found = TITLE_PATTERNS.filter(([, pattern]) => pattern.test(lower)).map(
    ([category]) => category,
  );
  const management = found.filter((category) =>
    MANAGEMENT_CATEGORIES.has(category),
  );
  return management.length ? management : found;
}

/**
 * The candidate's seniority: the level word in the current title when there
 * is one ("Senior", "Staff", "Junior", "II"), else a reading of their years
 * of experience. Null when neither says anything.
 */
export function inferCandidateLevel(
  currentRoleTitle: string | null,
  yearsOfExperience: number,
): SeniorityLevel | null {
  const fromTitle = normalizeSeniorityLevel(currentRoleTitle);
  if (fromTitle) return fromTitle;

  if (!(yearsOfExperience > 0)) return null;
  if (yearsOfExperience < 1) return 'entry';
  if (yearsOfExperience < 3) return 'junior';
  if (yearsOfExperience < 5) return 'mid';
  return 'senior';
}

/** Infer the candidate's role categories and level, once per batch. */
export function describeCandidateRole(
  source: CandidateRoleSource,
): CandidateRole {
  const categories = new Map<RoleCategory, number>();
  const raise = (category: RoleCategory, strength: number): void => {
    categories.set(category, Math.max(categories.get(category) ?? 0, strength));
  };

  const current = source.currentRoleTitle ?? '';
  for (const category of titleCategories(current)) {
    raise(category, CURRENT_TITLE_STRENGTH);
  }
  for (const title of source.roleTitles) {
    if (title === current) continue;
    for (const category of titleCategories(title)) {
      raise(category, PAST_TITLE_STRENGTH);
    }
  }

  const skillCounts = new Map<RoleCategory, number>();
  for (const skill of source.skills) {
    const category = SKILL_CATEGORIES.get(canonicalSkillKey(skill));
    if (category) {
      skillCounts.set(category, (skillCounts.get(category) ?? 0) + 1);
    }
  }
  for (const [category, count] of skillCounts) {
    raise(category, Math.min(SKILL_STRENGTH_CAP, count * SKILL_STRENGTH_STEP));
  }

  return {
    categories,
    level: inferCandidateLevel(
      source.currentRoleTitle,
      source.yearsOfExperience,
    ),
  };
}

/**
 * How well the job's role category suits the candidate, 0 to 100: the best
 * candidate category's strength times its affinity to the job's category.
 * An unknown or generic category ("" or a legacy "Engineering") is not a
 * mismatch and scores {@link NO_REQUIREMENT_SCORE}.
 */
export function roleCategoryFitScore(
  roleCategory: string,
  candidate: CandidateRole,
): number {
  const job = normalizeRoleCategory(roleCategory);
  if (!job) return NO_REQUIREMENT_SCORE;

  let best = 0;
  for (const [category, strength] of candidate.categories) {
    best = Math.max(best, strength * affinity(category, job));
  }
  return Math.round(best);
}

/** Level fit by distance in {@link SENIORITY_LEVELS}: 0 or 1 apart, 2, 3+. */
const LEVEL_FIT_BY_GAP = [100, 100, 40, 10];

/**
 * How well the job's seniority suits the candidate's, 0 to 100. One level
 * apart is a normal move; two or more is a mismatch in either direction, so
 * a senior engineer is a poor fit for a junior role as much as the reverse.
 * Neutral (100) when either level is unknown.
 */
export function levelFitScore(
  jobLevel: SeniorityLevel,
  candidate: CandidateRole,
): number {
  const jobIndex = SENIORITY_LEVELS.indexOf(jobLevel);
  if (!candidate.level || jobIndex < 0) return 100;
  const gap = Math.abs(SENIORITY_LEVELS.indexOf(candidate.level) - jobIndex);
  return LEVEL_FIT_BY_GAP[Math.min(gap, LEVEL_FIT_BY_GAP.length - 1)];
}
