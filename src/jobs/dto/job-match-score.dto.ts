import { ApiProperty } from '@nestjs/swagger';
import type { MatchTier } from '../types/job-search.types';
import { MATCH_TIERS } from './job-search-filters.dto';

/** Part keys, in the order every `parts` array lists the stated ones. */
export const MATCH_PART_KEYS = [
  'mustHave',
  'niceToHave',
  'experience',
  'roleFit',
] as const;

export type MatchPartKey = (typeof MATCH_PART_KEYS)[number];

/** Parts a posting may leave unstated (the must-have part is always there). */
export const OPTIONAL_MATCH_PART_KEYS = [
  'niceToHave',
  'experience',
  'roleFit',
] as const;

export type OptionalMatchPartKey = (typeof OPTIONAL_MATCH_PART_KEYS)[number];

/** Display label of each part. */
export const MATCH_PART_LABELS: Record<MatchPartKey, string> = {
  mustHave: 'Must-have requirements',
  niceToHave: 'Nice-to-have skills',
  experience: 'Experience',
  roleFit: 'Role fit',
};

/** Kinds of a requirement. */
export const MATCH_REQUIREMENT_KINDS = ['must', 'nice', 'other'] as const;
export type MatchRequirementKind = (typeof MATCH_REQUIREMENT_KINDS)[number];

/** How a met requirement was met: by name, or by meaning (embeddings). */
export const MATCH_REQUIREMENT_VIAS = ['name', 'meaning'] as const;
export type MatchRequirementVia = (typeof MATCH_REQUIREMENT_VIAS)[number];

/** Why a stored score may be outdated (`FeedItem.outdatedReason`). */
export const OUTDATED_REASONS = ['profile', 'description', 'scorer'] as const;
export type OutdatedReason = (typeof OUTDATED_REASONS)[number];

/** One part a posting states, with its effective weight. */
export class MatchPartDto {
  @ApiProperty({ enum: [...MATCH_PART_KEYS] })
  key: MatchPartKey;

  @ApiProperty({ example: 'Must-have requirements' })
  label: string;

  @ApiProperty({
    description:
      'Effective weight after leaving unstated parts out, 0..1; the weights sum to 1',
    example: 0.5556,
  })
  weight: number;

  @ApiProperty({ description: '0..100', example: 80 })
  score: number;

  @ApiProperty({ description: 'score x weight, 1 decimal', example: 44.4 })
  points: number;
}

/** One requirement of the posting and its verdict. */
export class MatchRequirementDto {
  @ApiProperty({ description: 'The requirement as extracted' })
  text: string;

  @ApiProperty({ enum: [...MATCH_REQUIREMENT_KINDS] })
  kind: MatchRequirementKind;

  @ApiProperty({ description: 'A core skill (weighs double)' })
  core: boolean;

  @ApiProperty()
  met: boolean;

  @ApiProperty({
    enum: [...MATCH_REQUIREMENT_VIAS],
    nullable: true,
    description:
      'name: exact, synonym or implied match; meaning: embedding match; null when missing',
  })
  via: MatchRequirementVia | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The profile-reading evidence line that supports it',
  })
  evidence: string | null;
}

/** The candidate's experience against the posting's. */
export class MatchExperienceDto {
  @ApiProperty()
  candidateYears: number;

  @ApiProperty({ type: String, nullable: true })
  candidateLevel: string | null;

  @ApiProperty({ type: Number, nullable: true })
  requiredYears: number | null;

  @ApiProperty({ type: String, nullable: true })
  requiredLevel: string | null;
}

/** The posting's role category and the candidate's fit for it. */
export class MatchRoleDto {
  @ApiProperty()
  category: string;

  @ApiProperty({ description: '0..100' })
  strength: number;

  @ApiProperty({ description: '0..100' })
  levelFit: number;
}

/** A stored match score on the wire (`JobMatchScore`). */
export class JobMatchScoreDto {
  @ApiProperty()
  jobId: string;

  @ApiProperty()
  source: string;

  @ApiProperty()
  jobTitle: string;

  @ApiProperty()
  company: string;

  @ApiProperty({ description: '0..100' })
  overall: number;

  @ApiProperty({
    enum: [...MATCH_TIERS],
    description: 'strong >= 80, moderate >= 70, else weak',
  })
  tier: MatchTier;

  @ApiProperty({
    type: [MatchPartDto],
    description: 'Only the parts the posting states, in MATCH_PART_KEYS order',
  })
  parts: MatchPartDto[];

  @ApiProperty({
    enum: [...OPTIONAL_MATCH_PART_KEYS],
    isArray: true,
    description: 'Parts left out because the posting does not state them',
  })
  notStated: OptionalMatchPartKey[];

  @ApiProperty({ type: [MatchRequirementDto] })
  requirements: MatchRequirementDto[];

  @ApiProperty({ type: MatchExperienceDto, nullable: true })
  experience: MatchExperienceDto | null;

  @ApiProperty({ type: MatchRoleDto, nullable: true })
  role: MatchRoleDto | null;

  @ApiProperty({ description: 'One deterministic sentence' })
  summary: string;

  @ApiProperty({
    description:
      'Scored with the fallback reading built from the Skills section',
  })
  basedOnSkillsOnly: boolean;

  @ApiProperty({ description: 'ISO 8601', format: 'date-time' })
  scoredAt: string;
}
