import { IsString, IsOptional, IsBoolean, IsNumber } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { JobListingResponseDto } from './search-jobs.dto';

/**
 * Request DTO for the public job board endpoint.
 */
export class PublicSearchRequestDto {
  @ApiProperty({ description: 'Search query string', example: 'software engineer' })
  @IsString()
  query: string;

  @ApiPropertyOptional({ description: 'Location filter', example: 'New York, NY' })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional({ description: 'Remote-only filter', example: true })
  @IsOptional()
  @IsBoolean()
  remote?: boolean;

  @ApiPropertyOptional({ description: 'Page number (1-based)', example: 1 })
  @IsOptional()
  @IsNumber()
  page?: number;

  @ApiPropertyOptional({ description: 'Results per page', example: 20 })
  @IsOptional()
  @IsNumber()
  pageSize?: number;
}

/**
 * Response DTO for the public job board endpoint.
 */
export class PublicSearchResponseDto {
  @ApiProperty({ description: 'Job listings', type: [JobListingResponseDto] })
  results: JobListingResponseDto[];

  @ApiProperty({ description: 'Total number of results' })
  total: number;

  @ApiProperty({ description: 'Current page number' })
  page: number;

  @ApiProperty({ description: 'Results per page' })
  pageSize: number;

  @ApiProperty({ description: 'Whether there are more pages' })
  hasMore: boolean;
}
