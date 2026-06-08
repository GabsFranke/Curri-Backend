import { IsString, IsOptional, IsBoolean, IsArray, IsNumber, IsEnum, IsObject } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { JobSearchFilters } from '../types/job.types';

/**
 * Request DTO for the job search endpoint.
 */
export class SearchJobsRequestDto {
  @ApiProperty({ description: 'Search query string', example: 'frontend developer' })
  @IsString()
  query: string;

  @ApiPropertyOptional({ description: 'Optional filters' })
  @IsOptional()
  @IsObject()
  filters?: JobSearchFilters;

  @ApiPropertyOptional({ description: 'Provider-specific configuration' })
  @IsOptional()
  @IsObject()
  providerConfig?: Record<string, unknown>;
}

/**
 * Individual job listing in a search response.
 */
export class JobListingResponseDto {
  @ApiProperty({ description: 'Unique job identifier' })
  id: string;

  @ApiProperty({ description: 'Job title' })
  title: string;

  @ApiProperty({ description: 'Company name' })
  company: string;

  @ApiProperty({ description: 'Job description snippet' })
  description: string;

  @ApiProperty({ description: 'URL to full job posting' })
  url: string;

  @ApiProperty({ description: 'Job location' })
  location: string;

  @ApiPropertyOptional({ description: 'Minimum salary' })
  salaryMin?: number;

  @ApiPropertyOptional({ description: 'Maximum salary' })
  salaryMax?: number;

  @ApiPropertyOptional({ description: 'Salary currency code' })
  salaryCurrency?: string;

  @ApiProperty({ description: 'Date the job was posted' })
  postedDate: Date;

  @ApiProperty({ description: 'Source provider' })
  source: string;
}

/**
 * Response DTO for the job search endpoint.
 */
export class SearchJobsResponseDto {
  @ApiProperty({ description: 'Search results', type: [JobListingResponseDto] })
  results: JobListingResponseDto[];

  @ApiProperty({ description: 'Total number of results' })
  total: number;

  @ApiProperty({ description: 'Current page number' })
  page: number;

  @ApiProperty({ description: 'Results per page' })
  pageSize: number;
}
