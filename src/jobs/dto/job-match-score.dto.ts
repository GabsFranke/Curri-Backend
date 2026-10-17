import { ApiProperty } from '@nestjs/swagger';
import {
  EXPERIENCE_VERDICTS,
  type ExperienceVerdict,
  ROLE_VERDICTS,
  type RoleVerdict,
} from '../shared/matching/match-judge.reply';
import type { MatchTier } from '../types/job-search.types';
import { MATCH_TIERS } from './job-search-filters.dto';

/** Kinds of a requirement: a must-have or a nice-to-have. */
export const MATCH_REQUIREMENT_KINDS = ['must', 'nice'] as const;
export type MatchRequirementKind = (typeof MATCH_REQUIREMENT_KINDS)[number];

/** Why a stored score may be outdated (`FeedItem.outdatedReason`). */
export const OUTDATED_REASONS = ['profile', 'description', 'scorer'] as const;
export type OutdatedReason = (typeof OUTDATED_REASONS)[number];

/** One requirement of the posting and the judge's verdict. */
export class MatchRequirementDto {
  @ApiProperty({ description: 'The requirement as extracted' })
  text: string;

  @ApiProperty({ enum: [...MATCH_REQUIREMENT_KINDS] })
  kind: MatchRequirementKind;

  @ApiProperty()
  met: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The profile line that shows it; null when not met',
  })
  evidence: string | null;
}

/** The candidate's experience against the posting's, as the judge saw it. */
export class MatchExperienceDto {
  @ApiProperty({ enum: [...EXPERIENCE_VERDICTS] })
  verdict: ExperienceVerdict;

  @ApiProperty({ description: "The judge's one short sentence" })
  note: string;

  @ApiProperty({ type: Number, nullable: true })
  candidateYears: number | null;

  @ApiProperty({ type: String, nullable: true })
  candidateLevel: string | null;

  @ApiProperty({ type: Number, nullable: true })
  requiredYears: number | null;

  @ApiProperty({ type: String, nullable: true })
  requiredLevel: string | null;
}

/** Whether the job's main work is the candidate's kind of work. */
export class MatchRoleDto {
  @ApiProperty({ enum: [...ROLE_VERDICTS] })
  verdict: RoleVerdict;

  @ApiProperty({ description: "The judge's one short sentence" })
  note: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The posting's role category, when known",
  })
  category: string | null;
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

  @ApiProperty({ description: "0..100, the judge's score" })
  overall: number;

  @ApiProperty({
    enum: [...MATCH_TIERS],
    description: 'strong >= 80, moderate >= 60, else weak',
  })
  tier: MatchTier;

  @ApiProperty({ type: [MatchRequirementDto] })
  requirements: MatchRequirementDto[];

  @ApiProperty({ type: MatchExperienceDto, nullable: true })
  experience: MatchExperienceDto | null;

  @ApiProperty({ type: MatchRoleDto, nullable: true })
  role: MatchRoleDto | null;

  @ApiProperty({ description: "The judge's one-sentence reason" })
  summary: string;

  @ApiProperty({ description: 'ISO 8601', format: 'date-time' })
  scoredAt: string;
}
