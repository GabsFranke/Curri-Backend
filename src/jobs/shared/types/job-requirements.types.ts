import { z } from 'zod';
import { JobListing } from '../../types/job.types';

export type { JobListing };

/** Seniority levels, lowest first. The order is used to compare levels. */
export const SENIORITY_LEVELS = [
  'entry',
  'junior',
  'mid',
  'senior',
  'lead',
  'executive',
] as const;

/**
 * Seniority levels including "junior" for LLM extraction.
 * Extends the base type used in CachedJobRequirements.
 */
export type SeniorityLevel = (typeof SENIORITY_LEVELS)[number];

/**
 * The fixed set of role categories the extractor may assign. A free-text
 * category ("Engineering" for every job) cannot separate a frontend role
 * from a backend one, so role fit is scored against this set instead.
 */
export const ROLE_CATEGORIES = [
  'frontend',
  'backend',
  'fullstack',
  'mobile',
  'data',
  'ml_ai',
  'devops_platform',
  'security',
  'qa',
  'design',
  'product',
  'engineering_management',
  'other',
] as const;

export type RoleCategory = (typeof ROLE_CATEGORIES)[number];

/** Caps on the extracted skill lists; longer lists are truncated, not rejected. */
export const MAX_MUST_HAVE_SKILLS = 10;
export const MAX_NICE_TO_HAVE_SKILLS = 8;

/** Confidence taken off an extraction whose seniority had to be guessed. */
const UNKNOWN_SENIORITY_CONFIDENCE_PENALTY = 0.2;

/**
 * Structured requirements extracted from a job description by the LLM.
 * Includes extraction metadata (confidence, timestamp, model used).
 */
export interface ExtractedRequirements {
  mustHaveSkills: string[];
  niceToHaveSkills: string[];
  minYearsExperience: number;
  seniorityLevel: SeniorityLevel;
  domain: string;
  /**
   * A {@link RoleCategory} for new extractions, or '' when unknown. Typed as
   * a string because cached rows written before the enum existed hold free
   * text.
   */
  roleCategory: string;
  /** Confidence score from 0.0 (keyword fallback) to 1.0 (highly confident LLM extraction) */
  confidence: number;
  /** When the extraction was performed */
  extractedAt: Date;
  /** Model identifier used for extraction */
  modelUsed: string;
}

/** Lowercase, turn every non-letter run into one space, trim. */
function toWords(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

const SENIORITY_ALIASES = new Map<string, SeniorityLevel>(
  Object.entries({
    entry: 'entry',
    intern: 'entry',
    internship: 'entry',
    graduate: 'entry',
    'new grad': 'entry',
    trainee: 'entry',
    apprentice: 'entry',
    junior: 'junior',
    jr: 'junior',
    associate: 'junior',
    mid: 'mid',
    intermediate: 'mid',
    middle: 'mid',
    ii: 'mid',
    senior: 'senior',
    sr: 'senior',
    'mid senior': 'senior',
    iii: 'senior',
    lead: 'lead',
    principal: 'lead',
    staff: 'lead',
    'tech lead': 'lead',
    'team lead': 'lead',
    architect: 'lead',
    executive: 'executive',
    director: 'executive',
    vp: 'executive',
    'vice president': 'executive',
    head: 'executive',
    chief: 'executive',
    'c level': 'executive',
  }),
);

/**
 * Map a model's seniority string onto {@link SeniorityLevel}.
 *
 * Accepts near-misses such as "Mid-Senior level" (senior), "Sr." (senior),
 * "Staff" (lead) or "Internship" (entry): the whole phrase is tried first
 * with any "level" word removed, then each word in order.
 *
 * @returns the level, or null when nothing recognizable is present
 */
export function normalizeSeniorityLevel(value: unknown): SeniorityLevel | null {
  if (typeof value !== 'string') return null;

  const phrase = toWords(value)
    .split(' ')
    .filter((word) => word && word !== 'level')
    .join(' ');
  if (!phrase) return null;

  const exact = SENIORITY_ALIASES.get(phrase);
  if (exact) return exact;

  for (const word of phrase.split(' ')) {
    const level = SENIORITY_ALIASES.get(word);
    if (level) return level;
  }
  return null;
}

const ROLE_CATEGORY_ALIASES = new Map<string, RoleCategory>(
  Object.entries({
    frontend: 'frontend',
    'front end': 'frontend',
    ui: 'frontend',
    'web frontend': 'frontend',
    backend: 'backend',
    'back end': 'backend',
    'server side': 'backend',
    fullstack: 'fullstack',
    'full stack': 'fullstack',
    mobile: 'mobile',
    ios: 'mobile',
    android: 'mobile',
    data: 'data',
    'data engineering': 'data',
    'data science': 'data',
    analytics: 'data',
    'data analytics': 'data',
    'business intelligence': 'data',
    ml: 'ml_ai',
    ai: 'ml_ai',
    'ai ml': 'ml_ai',
    'machine learning': 'ml_ai',
    'artificial intelligence': 'ml_ai',
    devops: 'devops_platform',
    platform: 'devops_platform',
    sre: 'devops_platform',
    'site reliability': 'devops_platform',
    infrastructure: 'devops_platform',
    cloud: 'devops_platform',
    security: 'security',
    cybersecurity: 'security',
    infosec: 'security',
    'information security': 'security',
    qa: 'qa',
    'quality assurance': 'qa',
    testing: 'qa',
    design: 'design',
    ux: 'design',
    'ui ux': 'design',
    'ux ui': 'design',
    'product design': 'design',
    product: 'product',
    'product management': 'product',
    'product manager': 'product',
    'product owner': 'product',
    'engineering management': 'engineering_management',
    'engineering manager': 'engineering_management',
    management: 'engineering_management',
  }) as Array<[string, RoleCategory]>,
);

/** Words that say "a technical role" without saying which kind. */
const GENERIC_ROLE_WORDS = new Set([
  'engineering',
  'engineer',
  'software',
  'development',
  'developer',
  'technology',
  'tech',
  'it',
]);

/**
 * Map a model's role category onto {@link RoleCategory}.
 *
 * Exact enum values and aliases ("Front-end", "Full Stack", "ML/AI",
 * "DevOps", "Product Management") map directly; otherwise the first word or
 * two-word phrase that is an alias wins ("Frontend Engineering" is frontend).
 * A generic engineering label ("Engineering", "Software Development") says
 * nothing about the kind of role and becomes '' (unknown, scored neutral);
 * any other unrecognized text is 'other'.
 */
export function normalizeRoleCategory(value: unknown): RoleCategory | '' {
  if (typeof value !== 'string') return '';
  const phrase = toWords(value);
  if (!phrase) return '';

  const enumValue = phrase.replace(/ /g, '_');
  if ((ROLE_CATEGORIES as readonly string[]).includes(enumValue)) {
    return enumValue as RoleCategory;
  }

  const exact = ROLE_CATEGORY_ALIASES.get(phrase);
  if (exact) return exact;

  const words = phrase.split(' ');
  for (let i = 0; i < words.length; i++) {
    const pair = ROLE_CATEGORY_ALIASES.get(`${words[i]} ${words[i + 1]}`);
    if (pair) return pair;
    const single = ROLE_CATEGORY_ALIASES.get(words[i]);
    if (single) return single;
  }

  return words.every((word) => GENERIC_ROLE_WORDS.has(word)) ? '' : 'other';
}

/** A finite number, or a string holding one ("0.8"), else undefined. */
function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const match = /\d+(?:\.\d+)?/.exec(value);
  return match ? Number(match[0]) : undefined;
}

/**
 * Minimum years as a whole number: "3+" is 3, "3-5 years" is 3, 2.5 is 2.
 * Missing or unreadable means no stated minimum (0); values are clamped to
 * 0-50.
 */
function toYears(value: unknown): number {
  const years = toNumber(value);
  if (years === undefined) return 0;
  return Math.min(50, Math.max(0, Math.floor(years)));
}

/** Confidence as 0-1; a percentage ("85", 85) is rescaled. */
function toConfidence(value: unknown): unknown {
  const confidence = toNumber(value);
  if (confidence === undefined) return value;
  return confidence > 1 && confidence <= 100 ? confidence / 100 : confidence;
}

/**
 * Trim, de-duplicate (case-insensitively, also against `exclude`) and cap a
 * skill list. Anything but an array is returned untouched for the schema to
 * reject.
 */
function cleanSkillList(
  value: unknown,
  cap: number,
  exclude: ReadonlySet<string> = new Set(),
): unknown {
  if (!Array.isArray(value)) return value;

  const seen = new Set(exclude);
  const skills: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const skill = entry.replace(/\s+/g, ' ').trim();
    const key = skill.toLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key);
    skills.push(skill);
  }
  return skills.slice(0, cap);
}

/**
 * Whether a skill list is non-empty with no non-blank string in it (such as
 * `[{"skill":"Go"}]`): a malformed reply, not a posting that names no
 * skill, which is an empty array.
 */
function hasNoSkillName(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    !value.some((entry) => typeof entry === 'string' && entry.trim() !== '')
  );
}

/**
 * Normalize a raw model reply before validation, so that near-misses are
 * repaired instead of discarding a paid extraction: enum fields are mapped
 * onto their allowed values, numeric fields are read from strings, and skill
 * lists are cleaned and capped. A seniority that cannot be recognized
 * becomes "mid" with lower confidence. A skill list with no skill name in it
 * ({@link hasNoSkillName}) is an issue: the reply is unusable, so it is not
 * cached as a posting with no skills.
 */
function normalizeLlmRequirements(raw: unknown, ctx: z.RefinementCtx): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return raw;
  }
  const input = raw as Record<string, unknown>;
  for (const field of ['mustHaveSkills', 'niceToHaveSkills'] as const) {
    if (hasNoSkillName(input[field])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field],
        message: 'A non-empty list with no skill name',
      });
    }
  }

  const mustHaveSkills = cleanSkillList(
    input.mustHaveSkills,
    MAX_MUST_HAVE_SKILLS,
  );
  const mustHaveKeys = new Set(
    Array.isArray(mustHaveSkills)
      ? mustHaveSkills.map((skill) => String(skill).toLowerCase())
      : [],
  );

  const seniorityLevel = normalizeSeniorityLevel(input.seniorityLevel);
  let confidence = toConfidence(input.confidence);
  if (seniorityLevel === null && typeof confidence === 'number') {
    confidence = Math.max(0, confidence - UNKNOWN_SENIORITY_CONFIDENCE_PENALTY);
  }

  return {
    ...input,
    mustHaveSkills,
    niceToHaveSkills:
      input.niceToHaveSkills == null
        ? []
        : cleanSkillList(
            input.niceToHaveSkills,
            MAX_NICE_TO_HAVE_SKILLS,
            mustHaveKeys,
          ),
    minYearsExperience: toYears(input.minYearsExperience),
    seniorityLevel: seniorityLevel ?? 'mid',
    domain: typeof input.domain === 'string' ? input.domain.trim() : '',
    roleCategory: normalizeRoleCategory(input.roleCategory),
    confidence,
  };
}

/**
 * Zod schema for validating the LLM's structured output.
 * This is the schema the LLM is prompted to produce JSON matching. The raw
 * reply is first repaired by {@link normalizeLlmRequirements}.
 */
export const LlmExtractedRequirementsSchema = z.preprocess(
  normalizeLlmRequirements,
  z.object({
    // Empty is valid: only concrete hard skills count, and a vague posting
    // names none. The judge still reads the whole posting.
    mustHaveSkills: z
      .array(z.string().min(1))
      .describe(
        'Concrete hard skills the posting explicitly requires, by short canonical name; empty when it names none.',
      ),
    niceToHaveSkills: z
      .array(z.string().min(1))
      .describe(
        'Preferred but not required skills. These are "bonus" qualifications.',
      ),
    minYearsExperience: z
      .number()
      .int()
      .min(0)
      .max(50)
      .describe('Minimum years of experience required; 0 when not stated.'),
    seniorityLevel: z
      .enum(SENIORITY_LEVELS)
      .describe(
        'The seniority level implied by the job title, required experience, and responsibilities.',
      ),
    domain: z
      .string()
      .describe(
        'The industry domain or sector (e.g., "Healthcare", "FinTech", "E-commerce", "SaaS"). Empty if unclear.',
      ),
    roleCategory: z
      .union([z.enum(ROLE_CATEGORIES), z.literal('')])
      .describe('The functional role category; empty when unknown.'),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .describe(
        'Your confidence in the accuracy of this extraction, from 0.0 (completely uncertain) to 1.0 (highly confident). Lower if the description is vague or missing key information.',
      ),
  }),
);

export type LlmExtractedRequirements = z.infer<
  typeof LlmExtractedRequirementsSchema
>;

/**
 * Cached job requirements: stored in the database and returned by RequirementExtractorService.
 * Keyed by `RequirementExtractorService.hashFor` (title, company and
 * description) for cross-user deduplication.
 */
export interface CachedJobRequirements {
  /** Unique cache entry ID */
  id: string;
  /** Cache key from `RequirementExtractorService.hashFor` */
  jobHash: string;
  /** The extracted requirements */
  requirements: ExtractedRequirements;
  /** When this cache entry was created */
  createdAt: Date;
  /** When this cache entry was last updated */
  updatedAt: Date;
}
