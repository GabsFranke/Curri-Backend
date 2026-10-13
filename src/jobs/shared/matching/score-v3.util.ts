/**
 * Score v3 (jobs scoring v3, phase 1): requirements matched against a
 * profile reading, exactly first and then by embedding similarity, and a
 * score over the parts the job states. Pure functions; the embeddings come
 * in as arguments (see `ScoreV3Service`).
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

/** Version of {@link MatchV3Score}. */
export const MATCH_V3_VERSION = 1;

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
export const V3_READING_WAIT_MS = 60_000;

/** Whether shadow scoring v3 runs (`JOBS_SCORING_V3=true`; default off). */
export function jobsScoringV3Enabled(
  raw: string | undefined = process.env.JOBS_SCORING_V3,
): boolean {
  return raw?.trim() === 'true';
}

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
  readingId: string;
  reading: {
    skills: Array<{ name: string; aliases: string[]; evidence: string }>;
    roleStrengths: Partial<Record<RoleCategory, number>>;
    seniority: SeniorityLevel;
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

/** The stored v3 score (`user_job_states.match_v3_score`), version 1. */
export interface MatchV3Score {
  version: typeof MATCH_V3_VERSION;
  readingId: string;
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
    level: SeniorityLevel;
    minYears: number;
    jobLevel: SeniorityLevel;
  };
  role: {
    /** The job's category; null when it states none. */
    category: RoleCategory | null;
    strength: number | null;
    levelFit: number;
  };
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

  return {
    version: MATCH_V3_VERSION,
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
  };
}
