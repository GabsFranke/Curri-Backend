import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, TransformFnParams, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import { trimString } from '../../../dto/dto-transforms';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';

/** Longest saved search name, after trimming. */
export const SAVED_SEARCH_NAME_MAX_LENGTH = 80;

/** Most queries one saved search may hold. */
export const SAVED_SEARCH_MAX_QUERIES = 10;

/**
 * Trims every string item of an array. Reads the original plain value (see
 * `dto-transforms.ts`); non-arrays and non-string items pass through so the
 * validators reject them.
 */
function trimEach({ obj, key }: TransformFnParams): unknown {
  const raw: unknown = (obj as Record<string, unknown>)[key];
  return Array.isArray(raw)
    ? raw.map((item: unknown) =>
        typeof item === 'string' ? item.trim() : item,
      )
    : raw;
}

/**
 * `POST /dashboard/jobs/saved-searches` body (contract 3.4
 * `CreateSavedSearchRequest`). Upserts by `(user, name)`: saving under an
 * existing name overwrites its queries and filters.
 */
export class CreateSavedSearchDto {
  @ApiProperty({
    description: 'Trimmed, 1 to 80 chars. Unique per user.',
    example: 'Remote React roles',
    minLength: 1,
    maxLength: SAVED_SEARCH_NAME_MAX_LENGTH,
  })
  @Transform(trimString)
  @IsString()
  @Length(1, SAVED_SEARCH_NAME_MAX_LENGTH)
  name: string;

  @ApiProperty({
    description:
      'Each trimmed, 2 to 200 chars. Case-insensitive duplicates are collapsed.',
    type: [String],
    example: ['react developer remote', 'frontend engineer'],
    minItems: 1,
    maxItems: SAVED_SEARCH_MAX_QUERIES,
  })
  @Transform(trimEach)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SAVED_SEARCH_MAX_QUERIES)
  @IsString({ each: true })
  @Length(2, 200, { each: true })
  queries: string[];

  @ApiPropertyOptional({ type: JobSearchFiltersDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters?: JobSearchFiltersDto;
}
