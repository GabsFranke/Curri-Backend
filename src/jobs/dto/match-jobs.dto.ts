import { IsString, IsArray, IsNumber, IsObject } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Request DTO for the job-candidate matching endpoint.
 */
export class MatchJobsRequestDto {
  @ApiProperty({ description: 'Candidate skills to match against', example: ['TypeScript', 'React'] })
  @IsArray()
  @IsString({ each: true })
  candidateSkills: string[];

  @ApiProperty({ description: 'Years of experience', example: 5 })
  @IsNumber()
  yearsOfExperience: number;

  @ApiProperty({ description: 'Job listing IDs to match against' })
  @IsArray()
  @IsString({ each: true })
  jobIds: string[];
}

/**
 * Decomposed match score response.
 */
export class MatchScoreResponseDto {
  @ApiProperty({ description: 'Required skills match score (0-100)' })
  mustHaveSkills: number;

  @ApiProperty({ description: 'Nice-to-have skills match score (0-100)' })
  niceToHaveSkills: number;

  @ApiProperty({ description: 'Experience match score (0-100)' })
  experience: number;

  @ApiProperty({ description: 'Domain/industry match score (0-100)' })
  domain: number;

  @ApiProperty({ description: 'Role fit score (0-100)' })
  roleFit: number;

  @ApiProperty({ description: 'Weighted overall match score (0-100)' })
  overall: number;
}

/**
 * Individual match result.
 */
export class JobMatchResultDto {
  @ApiProperty({ description: 'Job listing ID' })
  jobId: string;

  @ApiProperty({ description: 'Decomposed match scores' })
  matchScore: MatchScoreResponseDto;

  @ApiProperty({ description: 'Job title for display' })
  title: string;

  @ApiProperty({ description: 'Company name for display' })
  company: string;
}

/**
 * Response DTO for the match endpoint.
 */
export class MatchJobsResponseDto {
  @ApiProperty({ description: 'Ranked match results', type: [JobMatchResultDto] })
  matches: JobMatchResultDto[];
}
