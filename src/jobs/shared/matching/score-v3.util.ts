/**
 * The match score (jobs scoring v3): requirements matched against a profile
 * reading, exactly first and then by embedding similarity, and a score over
 * the parts the job states, with a one-sentence summary. Pure functions;
 * the embeddings come in as arguments (see `ScoreV3Service`).
 */
import {
  type ExtractedRequirements,
  type RoleCategory,
  type SeniorityLevel,
  normalizeRoleCategory,
} from '../types/job-requirements.types';
import {
  type CandidateRole,
  levelFitScore,
  roleCategoryFitScore,
} from './role-fit.util';
import {
  type SkillMatcherService,
  splitAlternatives,
} from './skill-matcher.service';
import { sanitizeUntrustedText } from '../llm/untrusted-text.util';

/**
 * Version of the stored JSON ({@link MatchV3Score}): 2 adds `summary` and
 * `basedOnSkillsOnly`. Version 1 was only ever written to the shadow
 * columns, now dropped.
 */
export const MATCH_SCORE_VERSION = 2;

/**
 * Version of the scoring rules, stored with every score
 * (`user_job_states.match_scorer_version`). Bump it whenever the rules,
 * the threshold or the reading prompt change: older scores then count as
 * outdated for the reason `scorer` and are refreshed for free.
 */
export const MATCH_SCORER_VERSION = 1;

/**
 * Cosine similarity at or above which a requirement is met by a reading
 * item. Specific to cohere.embed-english-v3 and the reading prompt.
 */
export const V3_MATCH_THRESHOLD = 0.4;

/** Weight of each part; the parts a job does not state are left out. */
export const V3_WEIGHTS = {
  must: 0.5,
  nice: 0.15,
  experience: 0.15,
  role: 0.1,
} as const;

/** Weight of a core skill in the must-have pool; other entries weigh 1. */
const CORE_WEIGHT = 2;

/**
 * Longest a match run waits for a fresh profile reading before it scores v3
 * with the stale one (or none). A run already waits about 9 s per uncached
 * job; a reading takes about 20 s, once per profile change.
 */
export const READING_WAIT_MS = 60_000;

export type V3ItemKind = 'skill' | 'industry' | 'narrative';

/** An embedded text of the reading (`search_document`). */
export interface V3ProfileItem {
  kind: V3ItemKind;
  text: string;
  /** A skill's evidence sentence; null for the other kinds. */
  evidence: string | null;
  embedding: number[];
}

/** What score v3 knows about the candidate. */
export interface V3Candidate {
  /** The profile reading's id; null for a skills-only fallback reading. */
  readingId: string | null;
  /** Built in code from the SKILLS section, not by a profile reading. */
  basedOnSkillsOnly: boolean;
  reading: {
    skills: Array<{ name: string; aliases: string[]; evidence: string }>;
    roleStrengths: Partial<Record<RoleCategory, number>>;
    /** Null when nothing in the profile tells it (a fallback reading). */
    seniority: SeniorityLevel | null;
    statedYears: number | null;
  };
  items: V3ProfileItem[];
  /** The SKILLS names of the profile (`UserMatchProfile.skills`). */
  profileSkills: string[];
  /** Dated work years (`calculateYearsOfExperience`). */
  datedYears: number;
}

/**
 * The job requirements score v3 reads. `coreSkills` and
 * `otherRequirements` come with the posting reading v2; until then they are
 * absent and count as empty.
 */
export type V3Requirements = Pick<
  ExtractedRequirements,
  | 'mustHaveSkills'
  | 'niceToHaveSkills'
  | 'minYearsExperience'
  | 'seniorityLevel'
  | 'roleCategory'
> & {
  coreSkills?: string[];
  otherRequirements?: string[];
};

export type V3RequirementKind = 'must' | 'nice' | 'other';

/** The verdict on one requirement. */
export interface V3RequirementVerdict {
  text: string;
  kind: V3RequirementKind;
  /** A core skill (weighs double in the must-have pool). */
  core: boolean;
  verdict: 'met' | 'missing';
  /** How it was met; null when missing. */
  via: 'exact' | 'embedding' | null;
  /** Best cosine over its alternatives (4 decimals); null when met exactly or nothing was compared. */
  similarity: number | null;
  /** The reading's evidence for a met requirement, when it has one. */
  evidence: string | null;
}

/** The stored score (`user_job_states.match_score`), version 2. */
export interface MatchV3Score {
  version: typeof MATCH_SCORE_VERSION;
  /** The profile reading's id; null for a skills-only fallback reading. */
  readingId: string | null;
  threshold: number;
  overall: number;
  /** Each part 0 to 100, null when the job does not state it. */
  parts: {
    must: number | null;
    nice: number | null;
    experience: number | null;
    role: number | null;
  };
  requirements: V3RequirementVerdict[];
  experience: {
    /** max(datedYears, statedYears). */
    years: number;
    statedYears: number | null;
    datedYears: number;
    level: SeniorityLevel | null;
    minYears: number;
    jobLevel: SeniorityLevel;
  };
  role: {
    /** The job's category; null when it states none. */
    category: RoleCategory | null;
    strength: number | null;
    levelFit: number;
  };
  /** One sentence from the checklist ({@link scoreSummary}). */
  summary: string;
  /** Scored with a fallback reading built from the SKILLS section. */
  basedOnSkillsOnly: boolean;
}

/** One requirement in score order, before its verdict. */
interface RequirementEntry {
  text: string;
  kind: V3RequirementKind;
  core: boolean;
}

/** Must-haves (core ones flagged), then other requirements, then nice-to-haves. */
function requirementEntries(requirements: V3Requirements): RequirementEntry[] {
  const core = new Set(
    (requirements.coreSkills ?? []).map((skill) => skill.trim().toLowerCase()),
  );
  return [
    ...requirements.mustHaveSkills.map(
      (text): RequirementEntry => ({
        text,
        kind: 'must',
        core: core.has(text.trim().toLowerCase()),
      }),
    ),
    ...(requirements.otherRequirements ?? []).map(
      (text): RequirementEntry => ({ text, kind: 'other', core: false }),
    ),
    ...requirements.niceToHaveSkills.map(
      (text): RequirementEntry => ({ text, kind: 'nice', core: false }),
    ),
  ];
}

/**
 * The phrases the embedding pass compares for one requirement: its
 * alternatives ({@link splitAlternatives}), or the requirement itself when
 * it names one thing.
 */
export function requirementAlternatives(text: string): string[] {
  const alternatives = splitAlternatives(text);
  return (alternatives.length ? alternatives : [text])
    .map((alternative) => alternative.trim())
    .filter(Boolean);
}

/**
 * The names the exact pass matches against: every reading skill name and
 * alias, then the profile's SKILLS names, de-duplicated.
 */
function exactNames(candidate: V3Candidate): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of [
    ...candidate.reading.skills.flatMap((skill) => [
      skill.name,
      ...skill.aliases,
    ]),
    ...candidate.profileSkills,
  ]) {
    const key = name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/**
 * The exact verdict: {@link SkillMatcherService.matchSkills} with the
 * restricted substring pass. Returns the name credited, or null.
 */
function exactMatch(
  matcher: SkillMatcherService,
  names: string[],
  text: string,
): string | null {
  const result = matcher.matchSkills(names, [text], { strictSubstring: true });
  return result.missing.length === 0 ? (result.matched[0] ?? null) : null;
}

/**
 * The phrases (`search_query`) whose embeddings {@link scoreJobV3} needs:
 * the alternatives of every requirement the exact pass leaves unmet.
 */
export function v3QueryPhrases(
  candidate: V3Candidate,
  requirements: V3Requirements,
  matcher: SkillMatcherService,
): string[] {
  const names = exactNames(candidate);
  const phrases = new Set<string>();
  for (const entry of requirementEntries(requirements)) {
    if (exactMatch(matcher, names, entry.text) !== null) continue;
    for (const alternative of requirementAlternatives(entry.text)) {
      phrases.add(alternative);
    }
  }
  return [...phrases];
}

/** Cosine similarity of two vectors of the same length. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

/** The share (0 to 100) of the weight met, or null for an empty pool. */
function weightedShare(
  entries: Array<{ weight: number; met: boolean }>,
): number | null {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (total === 0) return null;
  const met = entries.reduce(
    (sum, entry) => sum + (entry.met ? entry.weight : 0),
    0,
  );
  return (met / total) * 100;
}

/**
 * Score one job against a reading.
 *
 * Each requirement is met exactly ({@link exactMatch}: reading skill names
 * and aliases plus the profile's SKILLS names), else by the best cosine of
 * its alternatives against the reading's skill items (other requirements:
 * against every item) at or above {@link V3_MATCH_THRESHOLD}, else missing.
 *
 * Parts: must (weighted share met; core 2, other must-haves and other
 * requirements 1), nice (share met), experience (only when the job asks for
 * years: min(years / minYears, level fit), years = max(dated, stated)) and
 * role (the reading's strength for the job's category times level fit).
 * The overall is the {@link V3_WEIGHTS} average of the parts present,
 * rounded; 0 when none is.
 *
 * @param queryVectors - the embedding of every phrase of {@link v3QueryPhrases}
 * @throws Error when a phrase the embedding pass needs has no vector
 */
export function scoreJobV3(
  candidate: V3Candidate,
  requirements: V3Requirements,
  queryVectors: ReadonlyMap<string, number[]>,
  matcher: SkillMatcherService,
): MatchV3Score {
  const names = exactNames(candidate);
  const evidenceByName = new Map<string, string>();
  for (const skill of candidate.reading.skills) {
    for (const name of [skill.name, ...skill.aliases]) {
      const key = matcher.normalizeSkill(name);
      if (key && !evidenceByName.has(key)) {
        evidenceByName.set(key, skill.evidence);
      }
    }
  }
  const skillItems = candidate.items.filter((item) => item.kind === 'skill');

  const verdicts = requirementEntries(requirements).map(
    (entry): V3RequirementVerdict => {
      const matchedName = exactMatch(matcher, names, entry.text);
      if (matchedName !== null) {
        return {
          ...entry,
          verdict: 'met',
          via: 'exact',
          similarity: null,
          evidence:
            evidenceByName.get(matcher.normalizeSkill(matchedName)) ?? null,
        };
      }

      const pool = entry.kind === 'other' ? candidate.items : skillItems;
      let best = -Infinity;
      let bestItem: V3ProfileItem | null = null;
      for (const alternative of requirementAlternatives(entry.text)) {
        const query = queryVectors.get(alternative);
        if (!query) {
          throw new Error('No embedding for a requirement phrase');
        }
        for (const item of pool) {
          const similarity = cosineSimilarity(query, item.embedding);
          if (similarity > best) {
            best = similarity;
            bestItem = item;
          }
        }
      }

      const similarity = bestItem ? Number(best.toFixed(4)) : null;
      return bestItem && best >= V3_MATCH_THRESHOLD
        ? {
            ...entry,
            verdict: 'met',
            via: 'embedding',
            similarity,
            evidence: bestItem.evidence ?? bestItem.text,
          }
        : {
            ...entry,
            verdict: 'missing',
            via: null,
            similarity,
            evidence: null,
          };
    },
  );

  const candidateRole: CandidateRole = {
    categories: new Map(
      (
        Object.entries(candidate.reading.roleStrengths) as Array<
          [RoleCategory, number]
        >
      ).filter(([, strength]) => strength > 0),
    ),
    level: candidate.reading.seniority,
  };
  const levelFit = levelFitScore(requirements.seniorityLevel, candidateRole);

  const statedYears = candidate.reading.statedYears;
  const years = Math.max(candidate.datedYears, statedYears ?? 0);
  const minYears = requirements.minYearsExperience;
  const experience =
    minYears > 0
      ? Math.min(Math.min(100, (years / minYears) * 100), levelFit)
      : null;

  const category = normalizeRoleCategory(requirements.roleCategory) || null;
  const strength = category
    ? roleCategoryFitScore(category, candidateRole)
    : null;
  const role = strength === null ? null : (strength * levelFit) / 100;

  const parts: MatchV3Score['parts'] = {
    must: weightedShare(
      verdicts
        .filter((verdict) => verdict.kind !== 'nice')
        .map((verdict) => ({
          weight: verdict.core ? CORE_WEIGHT : 1,
          met: verdict.verdict === 'met',
        })),
    ),
    nice: weightedShare(
      verdicts
        .filter((verdict) => verdict.kind === 'nice')
        .map((verdict) => ({ weight: 1, met: verdict.verdict === 'met' })),
    ),
    experience,
    role,
  };

  let weight = 0;
  let sum = 0;
  for (const [part, value] of Object.entries(parts) as Array<
    [keyof typeof V3_WEIGHTS, number | null]
  >) {
    if (value === null) continue;
    weight += V3_WEIGHTS[part];
    sum += value * V3_WEIGHTS[part];
  }

  const score: Omit<MatchV3Score, 'summary'> = {
    version: MATCH_SCORE_VERSION,
    readingId: candidate.readingId,
    threshold: V3_MATCH_THRESHOLD,
    overall: weight > 0 ? Math.round(sum / weight) : 0,
    parts,
    requirements: verdicts,
    experience: {
      years,
      statedYears,
      datedYears: candidate.datedYears,
      level: candidate.reading.seniority,
      minYears,
      jobLevel: requirements.seniorityLevel,
    },
    role: { category, strength, levelFit },
    basedOnSkillsOnly: candidate.basedOnSkillsOnly,
  };
  return { ...score, summary: scoreSummary(score) };
}

/** Display label of each part, in the order the parts are listed. */
export const SCORE_PART_LABELS = {
  must: 'Must-have requirements',
  nice: 'Nice-to-have skills',
  experience: 'Experience',
  role: 'Role fit',
} as const;

/** Display label of each role category. */
export const ROLE_CATEGORY_LABELS: Record<RoleCategory, string> = {
  frontend: 'Frontend',
  backend: 'Backend',
  fullstack: 'Full stack',
  mobile: 'Mobile',
  data: 'Data',
  ml_ai: 'Machine learning and AI',
  devops_platform: 'DevOps and platform',
  security: 'Security',
  qa: 'QA and testing',
  design: 'Design',
  product: 'Product',
  engineering_management: 'Engineering management',
  other: 'Other',
};

/** Longest summary sentence. */
export const MAX_SUMMARY_CHARS = 240;

/** Missing requirements a summary names; the rest are counted. */
const SUMMARY_MISSING_NAMES = 3;

/** Longest requirement name in a summary. */
const SUMMARY_NAME_CHARS = 40;

/** `a`, `a and b`, `a, b and c`. */
function listOf(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * One deterministic sentence of at most {@link MAX_SUMMARY_CHARS}, from the
 * checklist only (requirement names are the only free text, sanitized):
 *
 * - `You meet {m} of {n} must-have requirements`, plus
 *   ` (missing {a}, {b}{ and k more})` naming at most 3 when some are
 *   missing; must-have requirements are the must-have skills and the other
 *   requirements;
 * - then `; experience fits` when the experience part is 100, or
 *   `; below the {y}+ years asked` when the years are short;
 * - then `; the role ({category}) is outside your main work` when role fit
 *   is below 50;
 * - then `.`;
 * - with no must-have requirement: `Matched on {parts}.`.
 *
 * Requirement names have their whitespace (new lines and tabs too)
 * collapsed to single spaces. A sentence over the cap drops its last
 * clauses (from the last `;`) whole, so it never stops inside a name or a
 * parenthesis; the first clause always fits (3 names of at most 40
 * characters).
 */
export function scoreSummary(score: Omit<MatchV3Score, 'summary'>): string {
  const pool = score.requirements.filter(
    (requirement) => requirement.kind !== 'nice',
  );
  if (pool.length === 0) {
    const stated = (
      Object.keys(SCORE_PART_LABELS) as Array<keyof typeof SCORE_PART_LABELS>
    )
      .filter((part) => score.parts[part] !== null)
      .map((part) => SCORE_PART_LABELS[part].toLowerCase());
    return capSummary(
      stated.length
        ? `Matched on ${listOf(stated)}.`
        : 'Matched on nothing the posting states.',
    );
  }

  const missing = pool.filter(
    (requirement) => requirement.verdict === 'missing',
  );
  let first = `You meet ${pool.length - missing.length} of ${pool.length} must-have requirements`;
  // A name that sanitizes to nothing is counted, never named.
  const named = missing
    .map((requirement) =>
      sanitizeUntrustedText(
        requirement.text.replace(/\s+/g, ' '),
        SUMMARY_NAME_CHARS,
      ),
    )
    .filter(Boolean)
    .slice(0, SUMMARY_MISSING_NAMES);
  if (named.length > 0) {
    const more = missing.length - named.length;
    first += ` (missing ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''})`;
  }
  const clauses = [first];

  const { experience } = score.parts;
  if (experience !== null && experience >= 100) {
    clauses.push('; experience fits');
  } else if (
    experience !== null &&
    score.experience.years < score.experience.minYears
  ) {
    clauses.push(`; below the ${score.experience.minYears}+ years asked`);
  }

  if (
    score.parts.role !== null &&
    score.parts.role < 50 &&
    score.role.category
  ) {
    clauses.push(
      `; the role (${ROLE_CATEGORY_LABELS[score.role.category]}) is outside your main work`,
    );
  }
  // Whole clauses only: never a cut inside a name or a parenthesis.
  while (
    clauses.length > 1 &&
    `${clauses.join('')}.`.length > MAX_SUMMARY_CHARS
  ) {
    clauses.pop();
  }
  return capSummary(`${clauses.join('')}.`);
}

/**
 * A sentence cut to {@link MAX_SUMMARY_CHARS} at a word, ending in a
 * period: a safeguard only, as the clauses already fit.
 */
function capSummary(sentence: string): string {
  if (sentence.length <= MAX_SUMMARY_CHARS) {
    return sentence;
  }
  const head = sentence.slice(0, MAX_SUMMARY_CHARS - 1);
  const cut = head.lastIndexOf(' ');
  return `${(cut > 0 ? head.slice(0, cut) : head).replace(/[\s,;:(]+$/, '')}.`;
}
