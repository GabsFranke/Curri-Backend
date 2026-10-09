import { ApiProperty } from '@nestjs/swagger';
import type { MatchTier } from '../types/job-search.types';
import { MATCH_TIERS } from './job-search-filters.dto';

/** Sub-score keys, in the order every `breakdown` array uses. */
export const MATCH_BREAKDOWN_KEYS = [
  'mustHaveSkills',
  'niceToHaveSkills',
  'experience',
  'domain',
  'roleFit',
] as const;

export type MatchBreakdownKey = (typeof MATCH_BREAKDOWN_KEYS)[number];

/** Display label of each sub-score. */
export const MATCH_BREAKDOWN_LABELS: Record<MatchBreakdownKey, string> = {
  mustHaveSkills: 'Must-have skills',
  niceToHaveSkills: 'Nice-to-have skills',
  experience: 'Experience',
  domain: 'Domain',
  roleFit: 'Role fit',
};

/** One weighted sub-score of a match (contract 3.1 `MatchBreakdownItem`). */
export class MatchBreakdownItemDto {
  @ApiProperty({ enum: [...MATCH_BREAKDOWN_KEYS] })
  key: MatchBreakdownKey;

  @ApiProperty({ example: 'Must-have skills' })
  label: string;

  @ApiProperty({ description: 'Share of the overall score', example: 0.5 })
  weight: number;

  @ApiProperty({ description: 'weight x 100', example: 50 })
  maxPoints: number;

  @ApiProperty({ description: 'Sub-score, integer 0-100', example: 80 })
  score: number;

  @ApiProperty({
    description: 'score x weight, rounded to 1 decimal',
    example: 40,
  })
  points: number;
}

/** A stored match score on the wire (contract 3.1 `JobMatchScore`). */
export class JobMatchScoreDto {
  @ApiProperty()
  jobId: string;

  @ApiProperty()
  source: string;

  @ApiProperty()
  jobTitle: string;

  @ApiProperty()
  company: string;

  @ApiProperty({ description: 'Integer 0-100' })
  overall: number;

  @ApiProperty({
    enum: [...MATCH_TIERS],
    description: 'strong >= 80, moderate >= 60, weak < 60',
  })
  tier: MatchTier;

  @ApiProperty({ description: '0-100' })
  mustHaveSkills: number;

  @ApiProperty({ description: '0-100' })
  niceToHaveSkills: number;

  @ApiProperty({ description: '0-100' })
  experience: number;

  @ApiProperty({ description: '0-100' })
  domain: number;

  @ApiProperty({ description: '0-100' })
  roleFit: number;

  @ApiProperty({
    type: [MatchBreakdownItemDto],
    description: 'Always 5 items, in MATCH_BREAKDOWN_KEYS order',
  })
  breakdown: MatchBreakdownItemDto[];

  @ApiProperty({ type: [String] })
  matchedMustHaveSkills: string[];

  @ApiProperty({ type: [String] })
  missingMustHaveSkills: string[];

  @ApiProperty({ type: [String] })
  matchedNiceToHaveSkills: string[];

  @ApiProperty({ type: [String] })
  missingNiceToHaveSkills: string[];

  @ApiProperty({ description: 'One sentence, at most 240 chars' })
  fitInsight: string;

  @ApiProperty({
    description:
      'true: scored from a short excerpt of the description, so the score is less reliable',
  })
  limitedDescription: boolean;

  @ApiProperty({ description: 'ISO 8601', format: 'date-time' })
  scoredAt: string;
}
