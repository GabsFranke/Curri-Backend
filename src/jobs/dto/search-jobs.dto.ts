import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsArray,
  IsNumber,
  IsBoolean,
  IsObject,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { JobListing, JobSearchResult } from '../types/job.types.js';

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

/** Filter sub-object for search requests. */
export class JobSearchFiltersDto {
  @ApiPropertyOptional({
    description: 'Filter by location (free-text)',
    example: 'San Francisco, CA',
  })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional({
    description: 'Show remote-only positions',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  remoteOnly?: boolean;

  @ApiPropertyOptional({
    description: 'Filter by seniority level',
    example: 'senior',
  })
  @IsOptional()
  @IsString()
  seniorityLevel?: string;

  @ApiPropertyOptional({
    description: 'Filter by domain / industry',
    example: 'fintech',
  })
  @IsOptional()
  @IsString()
  domain?: string;

  @ApiPropertyOptional({
    description: 'Filter by role category',
    example: 'backend',
  })
  @IsOptional()
  @IsString()
  roleCategory?: string;

  @ApiPropertyOptional({
    description: 'Minimum annual salary',
    example: 100000,
  })
  @IsOptional()
  @IsNumber()
  salaryMin?: number;

  @ApiPropertyOptional({
    description: 'Maximum annual salary',
    example: 200000,
  })
  @IsOptional()
  @IsNumber()
  salaryMax?: number;

  @ApiPropertyOptional({
    description: 'Only include jobs posted on or after this date (ISO-8601)',
    example: '2026-01-01',
  })
  @IsOptional()
  @IsString()
  postedAfter?: string;

  @ApiPropertyOptional({
    description: 'Only include jobs posted on or before this date (ISO-8601)',
    example: '2026-06-05',
  })
  @IsOptional()
  @IsString()
  postedBefore?: string;
}

/** Per-provider configuration overrides. */
export class ProviderConfigDto {
  @ApiPropertyOptional({
    description: 'Max results from this provider',
    example: 10,
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Provider-specific configuration overrides',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

/** Request DTO for the job search endpoint. */
export class SearchJobsRequestDto {
  @ApiProperty({
    description: 'Search query (keywords, job title, skills)',
    example: 'Senior Software Engineer TypeScript',
  })
  @IsString()
  query: string;

  @ApiProperty({
    description: 'Providers to search',
    example: ['linkedin', 'indeed'],
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  providers: string[];

  @ApiPropertyOptional({
    description: 'Per-provider config overrides',
    type: ProviderConfigDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProviderConfigDto)
  providerConfig?: Record<string, ProviderConfigDto>;

  @ApiPropertyOptional({
    description: 'Filters to narrow results',
    type: JobSearchFiltersDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters?: JobSearchFiltersDto;

  @ApiPropertyOptional({
    description: 'Page number (1-indexed)',
    example: 1,
    default: 1,
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Results per page',
    example: 20,
    default: 20,
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

/** Salary range in responses. */
export class SalaryRangeDto {
  @ApiPropertyOptional({ example: 100000 })
  min?: number;

  @ApiPropertyOptional({ example: 150000 })
  max?: number;

  @ApiProperty({ example: 'USD' })
  currency: string;
}

/** Job listing shape returned to API consumers. */
export class JobListingDto implements JobListing {
  @ApiProperty({ example: 'abc123' })
  id: string;

  @ApiProperty({ example: 'Senior Software Engineer' })
  title: string;

  @ApiProperty({ example: 'Acme Corp' })
  company: string;

  @ApiProperty({ example: 'We are looking for...' })
  description: string;

  @ApiProperty({ example: 'https://example.com/jobs/123' })
  url: string;

  @ApiProperty({ example: 'San Francisco, CA' })
  location: string;

  @ApiPropertyOptional({ type: SalaryRangeDto })
  salaryRange?: SalaryRangeDto;

  @ApiProperty({ example: '2026-06-01T00:00:00Z' })
  postedDate: string;

  @ApiProperty({ example: 'linkedin' })
  source: string;
}

/** Pagination metadata. */
export class PaginationMetaDto {
  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;

  @ApiProperty({ example: 150 })
  total: number;

  @ApiProperty({ example: 8 })
  totalPages: number;
}

/** Response DTO for the job search endpoint. */
export class SearchJobsResponseDto {
  @ApiProperty({
    description: 'Search result listings',
    type: [JobListingDto],
  })
  @ValidateNested({ each: true })
  @Type(() => JobListingDto)
  data: JobListingDto[];

  @ApiProperty({ type: PaginationMetaDto })
  @ValidateNested()
  @Type(() => PaginationMetaDto)
  pagination: PaginationMetaDto;
}
