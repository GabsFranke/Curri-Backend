import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { trimString } from '../../../dto/dto-transforms';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';
import { FEED_SORTS } from '../../feed/dto/feed.dto';
import type { FeedSort } from '../../feed/dto/feed.dto';

/** Longest saved search name, after trimming. */
export const MAX_SAVED_SEARCH_NAME_LENGTH = 80;

/** Wire `SavedJobSearch` (contract 3.1). */
export class SavedJobSearchDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Remote React roles' })
  name: string;

  @ApiProperty({ type: [String] })
  queries: string[];

  @ApiProperty({ type: JobSearchFiltersDto, nullable: true })
  filters: JobSearchFiltersDto | null;

  @ApiProperty({
    enum: [...FEED_SORTS],
    nullable: true,
    description: 'null for searches saved before sorts were stored',
  })
  sort: FeedSort | null;

  @ApiProperty({
    type: [String],
    description:
      'Uppercase ISO country codes the search runs for; [] for searches saved before Locations existed (applying one keeps the draft Locations)',
    example: ['AR'],
  })
  locations: string[];

  @ApiProperty({
    type: [String],
    description: 'queryKey() of the queries that came from AI',
  })
  aiQueryKeys: string[];

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;
}

/**
 * `POST /dashboard/jobs/saved-searches` body (contract 3.2
 * `CreateSavedSearchRequest`). The search itself is a snapshot of the
 * server-side draft; saving under an existing name overwrites that search.
 */
export class CreateSavedSearchRequestDto {
  @ApiProperty({
    description: `Trimmed, 1 to ${MAX_SAVED_SEARCH_NAME_LENGTH} chars. Unique per user.`,
    example: 'Remote React roles',
    minLength: 1,
    maxLength: MAX_SAVED_SEARCH_NAME_LENGTH,
  })
  @Transform(trimString)
  @IsString()
  @Length(1, MAX_SAVED_SEARCH_NAME_LENGTH)
  name: string;
}
