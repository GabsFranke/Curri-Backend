import { z } from 'zod';
import { sanitizeUntrustedText } from '../llm/untrusted-text.util';
import {
  ROLE_CATEGORIES,
  type RoleCategory,
  SENIORITY_LEVELS,
  normalizeSeniorityLevel,
} from '../types/job-requirements.types';

/** Caps on a reading; longer lists and strings are cut, not rejected. */
export const MAX_READING_SKILLS = 80;
export const MAX_SKILL_NAME_CHARS = 80;
export const MAX_SKILL_ALIASES = 5;
export const MAX_SKILL_ALIAS_CHARS = 60;
export const MAX_SKILL_EVIDENCE_CHARS = 240;
export const MAX_READING_INDUSTRIES = 10;
export const MAX_INDUSTRY_CHARS = 80;
const MAX_YEARS_NOTE_CHARS = 240;
/** Longest narrative text kept: the embedding model reads no more. */
const MAX_NARRATIVE_CHARS = 2048;

export const SKILL_SOURCES = [
  'work',
  'project',
  'education',
  'listed',
] as const;

/** A string, sanitized ({@link sanitizeUntrustedText}) and capped. */
const cleanText = (maxChars: number) =>
  z.string().transform((value) => sanitizeUntrustedText(value, maxChars));

/** A list of strings, each sanitized and capped, empty ones dropped. */
const cleanList = (maxItems: number, maxChars: number) =>
  z.array(z.unknown()).transform((values) =>
    values
      .map((value) => sanitizeUntrustedText(value, maxChars))
      .filter(Boolean)
      .slice(0, maxItems),
  );

const ReadingSkillSchema = z.object({
  name: cleanText(MAX_SKILL_NAME_CHARS).pipe(z.string().min(1)),
  aliases: cleanList(MAX_SKILL_ALIASES, MAX_SKILL_ALIAS_CHARS).default([]),
  evidence: cleanText(MAX_SKILL_EVIDENCE_CHARS),
  source: z.enum(SKILL_SOURCES),
  inferred: z.boolean().default(false),
});

export type ReadingSkill = z.infer<typeof ReadingSkillSchema>;

/**
 * A 0 to 100 strength, rounded; a value outside is clamped into the range,
 * and a missing category is 0.
 */
const strength = z
  .number()
  .transform((value) => Math.round(Math.min(100, Math.max(0, value))))
  .optional()
  .transform((value) => value ?? 0);

const RoleStrengthsSchema = z
  .object(
    Object.fromEntries(
      ROLE_CATEGORIES.map((category) => [category, strength]),
    ) as Record<RoleCategory, typeof strength>,
  )
  .transform((value) => value as Record<RoleCategory, number>);

/**
 * The profile reading as stored (`profile_readings.reading`, prompt version
 * 1). Every string is sanitized and capped; a skill entry that does not fit
 * the shape is dropped, the rest of the reading kept.
 */
export const ProfileReadingSchema = z.object({
  skills: z.array(z.unknown()).transform((entries) =>
    entries
      .flatMap((entry) => {
        const parsed = ReadingSkillSchema.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      })
      .slice(0, MAX_READING_SKILLS),
  ),
  industries: cleanList(MAX_READING_INDUSTRIES, MAX_INDUSTRY_CHARS).default([]),
  roleStrengths: RoleStrengthsSchema,
  seniority: z.preprocess(
    (value) => normalizeSeniorityLevel(value) ?? value,
    z.enum(SENIORITY_LEVELS),
  ),
  /** Total years the profile itself claims; null when none or unreadable. */
  statedYears: z.number().min(0).max(60).nullable().catch(null),
  /** The model's own count, kept for the record; never used for scoring. */
  professionalYears: z.number().min(0).nullable().catch(null),
  yearsNote: cleanText(MAX_YEARS_NOTE_CHARS).catch(''),
});

export type ProfileReadingV1 = z.infer<typeof ProfileReadingSchema>;

/**
 * A reply that could not be read as a profile reading. Its message names
 * what was wrong, never the reply's text, so it can be stored and logged.
 */
export class ProfileReadingReplyError extends Error {
  override readonly name = 'ProfileReadingReplyError';
}

/** A parsed reply, and how many of its skill entries did not fit the shape. */
export interface ParsedProfileReading {
  reading: ProfileReadingV1;
  droppedSkills: number;
}

/**
 * Parse the model's reply: the JSON object inside a code fence, or from its
 * first `{` to its last `}`, validated by {@link ProfileReadingSchema}.
 *
 * @throws ProfileReadingReplyError when it is not JSON or not a reading
 */
export function parseProfileReadingReply(text: string): ParsedProfileReading {
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(text);
  const body = fenced
    ? fenced[1]
    : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new ProfileReadingReplyError('The reply is not a JSON object');
  }

  const parsed = ProfileReadingSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`)
      .join('; ');
    throw new ProfileReadingReplyError(
      `The reply does not match the reading shape (${issues})`,
    );
  }
  const entries = (raw as { skills: unknown[] }).skills;
  return {
    reading: parsed.data,
    droppedSkills: entries.filter(
      (entry) => !ReadingSkillSchema.safeParse(entry).success,
    ).length,
  };
}

export type ReadingItemKind = 'skill' | 'industry' | 'narrative';

/** A text of a reading to embed, before its embedding exists. */
export interface ReadingItemDraft {
  kind: ReadingItemKind;
  text: string;
  /** A skill's evidence sentence; null for the other kinds. */
  evidence: string | null;
}

/**
 * The texts a reading embeds (`search_document`), in this order: each skill
 * as "name (aliases): evidence", each industry, then each distinct
 * narrative text of the profile (sanitized and capped).
 */
export function readingItemDrafts(
  reading: Pick<ProfileReadingV1, 'skills' | 'industries'>,
  narrative: string[],
): ReadingItemDraft[] {
  const skills = reading.skills.map(
    (skill): ReadingItemDraft => ({
      kind: 'skill',
      text: `${skill.name}${skill.aliases.length ? ` (${skill.aliases.join(', ')})` : ''}: ${skill.evidence}`,
      evidence: skill.evidence,
    }),
  );
  const industries = reading.industries.map(
    (industry): ReadingItemDraft => ({
      kind: 'industry',
      text: industry,
      evidence: null,
    }),
  );
  const texts = [
    ...new Set(
      narrative
        .map((text) => sanitizeUntrustedText(text, MAX_NARRATIVE_CHARS))
        .filter(Boolean),
    ),
  ];
  return [
    ...skills,
    ...industries,
    ...texts.map(
      (text): ReadingItemDraft => ({ kind: 'narrative', text, evidence: null }),
    ),
  ];
}
