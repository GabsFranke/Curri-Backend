import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsArray,
  IsUUID,
  ValidateNested,
  IsNumber,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  MatchScore as IMatchScore,
  MatchSubScore as IMatchSubScore,
} from '../types/job.types.js';

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

/** Request DTO for matching a user profile against one or more job listings. */
export class MatchJobsRequestDto {
  @ApiProperty({
    description: 'IDs of job listings to match against',
    example: ['abc123', 'def456'],
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  jobIds: string[];

  @ApiPropertyOptional({
    description:
      'CV ID to use for matching. If omitted the user profile data is used instead.',
    example: 'cv-uuid-here',
  })
  @IsOptional()
  @IsUUID()
  cvId?: string;
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

/** Single match dimension returned to consumers. */
export class MatchSubScoreDto implements IMatchSubScore {
  @ApiProperty({
    description: 'Dimension score (0–100)',
    example: 85,
  })
  @IsNumber()
  @Min(0)
  @Max(100)
  score: number;

  @ApiProperty({
    description: 'Matched items from the user profile',
    example: ['TypeScript', 'Node.js'],
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  matched: string[];

  @ApiProperty({
    description: 'Required items missing from the user profile',
    example: ['GraphQL', 'Docker'],
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  missing: string[];

  @ApiProperty({
    description: 'Weight of this dimension (0–1)',
    example: 0.3,
  })
  @IsNumber()
  @Min(0)
  @Max(1)
  weight: number;
}

/** Full decomposed match score for a single job. */
export class MatchScoreDto implements IMatchScore {
  @ApiProperty({
    description: 'Overall match percentage (0–100)',
    example: 78,
  })
  @IsNumber()
  @Min(0)
  @Max(100)
  overall: number;

  @ApiProperty({ type: MatchSubScoreDto })
  @ValidateNested()
  @Type(() => MatchSubScoreDto)
  mustHaveSkills: MatchSubScoreDto;

  @ApiProperty({ type: MatchSubScoreDto })
  @ValidateNested()
  @Type(() => MatchSubScoreDto)
  niceToHaveSkills: MatchSubScoreDto;

  @ApiProperty({ type: MatchSubScoreDto })
  @ValidateNested()
  @Type(() => MatchSubScoreDto)
  experience: MatchSubScoreDto;

  @ApiProperty({ type: MatchSubScoreDto })
  @ValidateNested()
  @Type(() => MatchSubScoreDto)
  domain: MatchSubScoreDto;

  @ApiProperty({ type: MatchSubScoreDto })
  @ValidateNested()
  @Type(() => MatchSubScoreDto)
  roleFit: MatchSubScoreDto;
}

/** Per-job match result. */
export class JobMatchResultDto {
  @ApiProperty({
    description: 'Job listing ID that was matched',
    example: 'abc123',
  })
  @IsString()
  jobId: string;

  @ApiProperty({ type: MatchScoreDto })
  @ValidateNested()
  @Type(() => MatchScoreDto)
  matchScore: MatchScoreDto;
}

/** Response DTO for the match endpoint. */
export class MatchJobsResponseDto {
  @ApiProperty({
    description: 'Match results, one per requested job ID',
    type: [JobMatchResultDto],
  })
  @ValidateNested({ each: true })
  @Type(() => JobMatchResultDto)
  results: JobMatchResultDto[];
}
