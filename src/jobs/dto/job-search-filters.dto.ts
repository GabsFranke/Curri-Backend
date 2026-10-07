import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';
import type { MatchTier } from '../types/job-search.types';
import { toBooleanFlag } from './dto-transforms';
import { JOB_SOURCE_PATTERN } from './job-ref.dto';

/** Every {@link MatchTier}, for validation and Swagger. */
export const MATCH_TIERS: readonly MatchTier[] = ['strong', 'moderate', 'weak'];

/**
 * Wire `JobSearchFilters` (contract 3.1): post-search filters a dashboard
 * client may send, nested in search and saved-search requests with
 * `@ValidateNested() @Type(() => JobSearchFiltersDto)`.
 *
 * Distinct from the provider-side `JobSearchFilters` in `types/job.types.ts`,
 * which is forwarded to provider APIs.
 */
export class JobSearchFiltersDto {
  @ApiPropertyOptional({
    description: 'true = remote only, false = on-site only',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  remote?: boolean;

  @ApiPropertyOptional({
    description: 'Minimum annual salary',
    minimum: 0,
    example: 100000,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  salaryMin?: number;

  @ApiPropertyOptional({
    description: 'Keep listings from these registered sources only',
    type: [String],
    example: ['fixture'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @Matches(JOB_SOURCE_PATTERN, {
    each: true,
    message: 'each source must be a lowercase provider id',
  })
  sources?: string[];

  @ApiPropertyOptional({
    description: 'Keep jobs in this stored match tier only',
    enum: [...MATCH_TIERS],
  })
  @IsOptional()
  @IsIn(MATCH_TIERS)
  matchTier?: MatchTier;
}
