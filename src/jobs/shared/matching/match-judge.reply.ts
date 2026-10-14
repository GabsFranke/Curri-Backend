import { z } from 'zod';
import { sanitizeUntrustedText } from '../llm/untrusted-text.util';
import {
  type ExtractedRequirements,
  normalizeRoleCategory,
  normalizeSeniorityLevel,
} from '../types/job-requirements.types';
import type { JudgeRequirement } from './match-judge.prompt';

/** Version of the stored match score JSON (`user_job_states.match_score`). */
export const MATCH_SCORE_VERSION = 3;

/**
 * Version of the scoring rules (`user_job_states.match_scorer_version`):
 * the judge's model group, rubric and parsing. A score of another version
 * is outdated for the reason `scorer`; bump it when they change.
 */
export const MATCH_SCORER_VERSION = 2;

/** The judge's experience verdicts. */
export const EXPERIENCE_VERDICTS = [
  'meets',
  'close',
  'below',
  'above',
  'not_stated',
] as const;
export type ExperienceVerdict = (typeof EXPERIENCE_VERDICTS)[number];

/** The judge's role verdicts. */
export const ROLE_VERDICTS = ['match', 'adjacent', 'different'] as const;
export type RoleVerdict = (typeof ROLE_VERDICTS)[number];

const EVIDENCE_CHARS = 300;
const NOTE_CHARS = 200;
const SUMMARY_CHARS = 300;
/** Years beyond this are a misreading, not a career. */
const MAX_YEARS = 60;

/** The stored score of one judged job (`match_score`, version 3). */
export interface JudgedScore {
  version: typeof MATCH_SCORE_VERSION;
  /** The model that judged it. */
  model: string;
  /** 0..100, an integer. */
  overall: number;
  requirements: Array<{
    text: string;
    kind: 'must' | 'nice';
    met: boolean;
    evidence: string | null;
  }>;
  experience: {
    verdict: ExperienceVerdict;
    note: string;
    candidateYears: number | null;
    candidateLevel: string | null;
    requiredYears: number | null;
    requiredLevel: string | null;
  } | null;
  role: {
    verdict: RoleVerdict;
    note: string;
    category: string | null;
  } | null;
  /** The judge's one-sentence reason. */
  summary: string;
}

/** A block the judge wrote malformed is dropped (null), not the reply. */
const optionalBlock = <T extends z.ZodTypeAny>(schema: T) =>
  schema.nullable().optional().catch(null);

/** The judge's reply as the rubric asks for it; extra keys are ignored. */
const JudgeReplySchema = z.object({
  requirements: z
    .array(
      z.object({
        id: z.string(),
        met: z.boolean(),
        evidence: z.string().nullable().optional(),
      }),
    )
    .default([]),
  experience: optionalBlock(
    z.object({
      verdict: z.enum(EXPERIENCE_VERDICTS),
      candidateYears: z.number().nullable().optional(),
      candidateLevel: z.string().nullable().optional(),
      note: z.string().nullable().optional(),
    }),
  ),
  role: optionalBlock(
    z.object({
      verdict: z.enum(ROLE_VERDICTS),
      note: z.string().nullable().optional(),
    }),
  ),
  overall: z.number().finite(),
  reason: z.string(),
});

export type JudgeReply = z.infer<typeof JudgeReplySchema>;

/**
 * The judge's reply text read as {@link JudgeReply}: the JSON object between
 * its first `{` and its last `}` (a code fence or a stray sentence around it
 * is ignored). Null when there is none or it does not fit the schema.
 */
export function parseJudgeReply(text: string): JudgeReply | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    const parsed = JudgeReplySchema.safeParse(
      JSON.parse(text.slice(start, end + 1)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A model string cleaned and capped, or '' for none. */
const clean = (text: string | null | undefined, max: number): string =>
  sanitizeUntrustedText(text ?? '', max);

/**
 * The stored score of a parsed reply: every requirement of `listed` in
 * order, met only when the judge said so, with its evidence (only for a
 * met one); a requirement the judge left out counts as not met
 * (`leftOut` counts them); the required years and level and the role
 * category from the posting reading; every model string cleaned and capped
 * (evidence 300 characters, notes 200, the summary 300); `overall` an
 * integer in 0..100.
 */
export function toJudgedScore(
  reply: JudgeReply,
  listed: JudgeRequirement[],
  posting: Pick<
    ExtractedRequirements,
    'minYearsExperience' | 'seniorityLevel' | 'roleCategory'
  >,
  model: string,
): { score: JudgedScore; leftOut: number } {
  const byId = new Map<string, JudgeReply['requirements'][number]>();
  for (const entry of reply.requirements) {
    if (!byId.has(entry.id)) byId.set(entry.id, entry);
  }
  let leftOut = 0;
  const requirements = listed.map((requirement, index) => {
    const entry = byId.get(`r${index + 1}`);
    if (!entry) leftOut += 1;
    const met = entry?.met === true;
    const evidence = met ? clean(entry?.evidence, EVIDENCE_CHARS) : '';
    return {
      text: requirement.text,
      kind: requirement.kind,
      met,
      evidence: evidence || null,
    };
  });

  const experience = reply.experience
    ? {
        verdict: reply.experience.verdict,
        note: clean(reply.experience.note, NOTE_CHARS),
        candidateYears:
          typeof reply.experience.candidateYears === 'number' &&
          Number.isFinite(reply.experience.candidateYears)
            ? Math.round(
                Math.min(
                  MAX_YEARS,
                  Math.max(0, reply.experience.candidateYears),
                ) * 10,
              ) / 10
            : null,
        candidateLevel: normalizeSeniorityLevel(
          reply.experience.candidateLevel,
        ),
        requiredYears:
          posting.minYearsExperience > 0 ? posting.minYearsExperience : null,
        requiredLevel: normalizeSeniorityLevel(posting.seniorityLevel),
      }
    : null;
  const role = reply.role
    ? {
        verdict: reply.role.verdict,
        note: clean(reply.role.note, NOTE_CHARS),
        category: normalizeRoleCategory(posting.roleCategory) || null,
      }
    : null;

  return {
    score: {
      version: MATCH_SCORE_VERSION,
      model,
      overall: Math.round(Math.min(100, Math.max(0, reply.overall))),
      requirements,
      experience,
      role,
      summary: clean(reply.reason, SUMMARY_CHARS),
    },
    leftOut,
  };
}
