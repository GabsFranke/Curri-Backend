import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsNumber,
  IsBoolean,
  Min,
  Max,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JobListingDto } from './search-jobs.dto.js';

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

/**
 * Public job board search request.
 * Simplified request — no authentication required, limited filtering.
 */
export class PublicSearchRequestDto {
  @ApiProperty({
    description: 'Search query (keywords, job title, skills)',
    example: 'Software Engineer',
  })
  @IsString()
  query: string;

  @ApiPropertyOptional({
    description: 'Filter by location',
    example: 'New York, NY',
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
  @Max(50)
  limit?: number = 20;
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

/** Public-facing pagination metadata. */
export class PublicPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;

  @ApiProperty({ example: 120 })
  total: number;

  @ApiProperty({ example: 6 })
  totalPages: number;
}

/** Response DTO for the public job board endpoint. */
export class PublicSearchResponseDto {
  @ApiProperty({
    description: 'Public job listings',
    type: [JobListingDto],
  })
  @ValidateNested({ each: true })
  @Type(() => JobListingDto)
  data: JobListingDto[];

  @ApiProperty({ type: PublicPaginationMetaDto })
  @ValidateNested()
  @Type(() => PublicPaginationMetaDto)
  pagination: PublicPaginationMetaDto;
}
