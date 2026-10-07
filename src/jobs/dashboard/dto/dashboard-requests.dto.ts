import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { toBooleanFlag, trimString } from '../../dto/dto-transforms';
import { JobRefDto } from '../../dto/job-ref.dto';
import { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import { MAX_JOBS_PER_MATCH } from '../../shared/matching/matching.types';
import type { JobSort } from '../../types/job-search.types';

/** Every {@link JobSort}, for validation and Swagger. */
export const JOB_SORTS: readonly JobSort[] = ['relevance', 'date', 'match'];

/** Most queries one dashboard search or saved search may carry. */
export const MAX_SEARCH_QUERIES = 10;

/** Most existing queries a suggest request may send. */
export const MAX_EXISTING_QUERIES = 20;

/** Highest page number a dashboard search accepts. */
export const MAX_SEARCH_PAGE = 50;

/**
 * Trims every string item of an array field. Non-arrays and non-string items
 * pass through unchanged so the validators reject them.
 */
function trimStringItems({
  obj,
  key,
}: {
  obj: Record<string, unknown>;
  key: string;
}): unknown {
  const raw = obj[key];
  return Array.isArray(raw)
    ? raw.map((item: unknown) =>
        typeof item === 'string' ? item.trim() : item,
      )
    : raw;
}

/** `POST /dashboard/jobs/queries/suggest` body. */
export class SuggestQueriesRequestDto {
  @ApiProperty({
    description: 'Queries already in use; suggestions never repeat them',
    type: [String],
    maxItems: MAX_EXISTING_QUERIES,
    example: ['frontend engineer react'],
  })
  @Transform(trimStringItems)
  @IsArray()
  @ArrayMaxSize(MAX_EXISTING_QUERIES)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  existingQueries: string[];
}

/** `POST /dashboard/jobs/search` body (contract 3.4 `DashboardSearchRequest`). */
export class DashboardSearchRequestDto {
  @ApiProperty({
    description:
      'Search queries; case-insensitive duplicates are collapsed server-side',
    type: [String],
    minItems: 1,
    maxItems: MAX_SEARCH_QUERIES,
    example: ['frontend engineer react', 'ui engineer remote'],
  })
  @Transform(trimStringItems)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SEARCH_QUERIES)
  @IsString({ each: true })
  @Length(2, 200, { each: true })
  queries: string[];

  @ApiPropertyOptional({ type: JobSearchFiltersDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters?: JobSearchFiltersDto;

  @ApiPropertyOptional({ enum: [...JOB_SORTS], default: 'relevance' })
  @IsOptional()
  @IsIn(JOB_SORTS)
  sort?: JobSort;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_SEARCH_PAGE, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SEARCH_PAGE)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({
    description: 'true bypasses the 15-minute per-(provider, query) cache',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  refresh?: boolean;
}

/** `POST /dashboard/jobs/match/estimate` body. */
export class MatchEstimateRequestDto {
  @ApiProperty({
    type: [JobRefDto],
    minItems: 1,
    maxItems: MAX_JOBS_PER_MATCH,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_JOBS_PER_MATCH)
  @ValidateNested({ each: true })
  @Type(() => JobRefDto)
  jobs: JobRefDto[];
}

/** `POST /dashboard/jobs/match` body (contract 3.4 plus critic fix C6). */
export class MatchRequestDto extends MatchEstimateRequestDto {
  @ApiPropertyOptional({
    description:
      'true = only run as the one-time free match. When it cannot be granted the request fails with 409 FREE_MATCH_UNAVAILABLE before any LLM call, and never falls back to a paid match.',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  expectFree?: boolean;
}

/** `POST /dashboard/jobs/:source/:jobId/tailor` body. Exactly one of `templateId` and `cvId`. */
export class TailorCvRequestDto {
  @ApiPropertyOptional({
    description: 'Create a NEW CV from this template',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({
    description: 'Write the job fields onto this EXISTING CV',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  cvId?: string;

  @ApiPropertyOptional({
    description:
      'Name of the new CV (templateId only). Default "<title> at <company>".',
    minLength: 1,
    maxLength: 120,
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Length(1, 120)
  cvName?: string;
}
