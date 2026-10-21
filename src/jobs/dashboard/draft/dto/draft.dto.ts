import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import { ChargeSummaryDto } from '../../../dto/charge-summary.dto';
import {
  toCountryCodes,
  trimString,
  trimStringItems,
} from '../../../dto/dto-transforms';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';
import { ISO_COUNTRY_CODES } from '../../../shared/countries/countries.util';
import { FEED_SORTS } from '../../feed/dto/feed.dto';
import type { FeedSort } from '../../feed/dto/feed.dto';

/** Most queries a search draft (and so a search run or saved search) may hold. */
export const MAX_DRAFT_QUERIES = 10;

/** Shortest draft query after trimming. */
export const MIN_DRAFT_QUERY_LENGTH = 2;

/** Longest draft query after trimming. */
export const MAX_DRAFT_QUERY_LENGTH = 200;

/**
 * Most Locations a search draft (and so a search run or saved search) may
 * hold: every query runs once per Location.
 */
export const MAX_SEARCH_LOCATIONS = 3;

/**
 * Query build modes (contract 3.2 `BuildQueriesRequest.mode`):
 * - `seed`: write the built queries into the draft only when it has none
 * - `replace`: overwrite the draft queries, keeping filters and sort
 */
export const BUILD_QUERIES_MODES = ['seed', 'replace'] as const;
export type BuildQueriesMode = (typeof BUILD_QUERIES_MODES)[number];

/** The user's server-side search draft (contract 3.1 `SearchDraft`). */
export class SearchDraftDto {
  @ApiProperty({
    type: [String],
    description: `0 to ${MAX_DRAFT_QUERIES}, deduped case-insensitively`,
  })
  queries: string[];

  @ApiProperty({ type: JobSearchFiltersDto })
  filters: JobSearchFiltersDto;

  @ApiProperty({ enum: [...FEED_SORTS] })
  sort: FeedSort;

  @ApiProperty({
    type: [String],
    description: `The countries the candidate can work from: 0 to ${MAX_SEARCH_LOCATIONS} uppercase ISO 3166-1 alpha-2 codes. Every query runs once per Location; a search run needs at least one.`,
    example: ['AR'],
  })
  locations: string[];

  @ApiProperty({
    type: [String],
    description:
      'queryKey() of the draft queries that came from AI (suggest or the initial build)',
  })
  aiQueryKeys: string[];

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      'The reason AI gave for an AI query, keyed by queryKey(); an AI query may have none. Server-owned: suggest and build write them, PUT keeps those of AI queries still in the draft, applying a saved search clears them.',
    example: {
      'ui engineer typescript':
        'You built typed React interfaces in your last two roles.',
    },
  })
  aiQueryReasons: Record<string, string>;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null when the user never saved a draft',
  })
  updatedAt: string | null;

  @ApiProperty({
    description:
      'Draft queries x registered providers x Locations (one when there is none) that are not fresh in the query log (remote filter of the draft)',
  })
  providerRequests: number;
}

/** Built search queries (contract 3.1 `BuiltQueries`). */
export class BuiltQueriesDto {
  @ApiProperty({
    type: [String],
    description:
      'The AI starter list of job titles built from the whole profile, at most 7 (English first, then at most one per non-English Location language); empty without anything to build from. Their reasons are in the draft (aiQueryReasons).',
  })
  queries: string[];

  @ApiProperty({
    type: [String],
    description: 'The same list: every built query comes from AI',
  })
  aiQueries: string[];
}

/** `POST /dashboard/jobs/queries/build` response (contract 3.1 `BuildQueriesResponse`). */
export class BuildQueriesResponseDto {
  @ApiProperty({ type: BuiltQueriesDto })
  built: BuiltQueriesDto;

  @ApiProperty({
    type: ChargeSummaryDto,
    nullable: true,
    description:
      'The charge of a paid build (once the free scores are all used); null when nothing was charged: a free build, the cached list of the current profile, or no call',
  })
  charge: ChargeSummaryDto | null;

  @ApiProperty({ type: SearchDraftDto })
  draft: SearchDraftDto;
}

/** `POST /dashboard/jobs/search-draft/suggest` response (contract 3.1 `SuggestQueriesResponse`). */
export class SuggestQueriesResponseDto {
  @ApiProperty({
    type: [String],
    description:
      '0-3 job titles, plus at most one per non-English Location language, already appended to the draft',
  })
  suggestions: string[];

  @ApiProperty({ type: ChargeSummaryDto })
  charge: ChargeSummaryDto;

  @ApiProperty({ type: SearchDraftDto })
  draft: SearchDraftDto;
}

/** `PUT /dashboard/jobs/search-draft` body (contract 3.2 `PutSearchDraftRequest`). */
export class PutSearchDraftRequestDto {
  @ApiProperty({
    type: [String],
    maxItems: MAX_DRAFT_QUERIES,
    description: `Each trimmed, ${MIN_DRAFT_QUERY_LENGTH} to ${MAX_DRAFT_QUERY_LENGTH} chars. Whitespace is collapsed and case-insensitive duplicates are dropped server-side.`,
    example: ['frontend engineer react', 'ui engineer remote'],
  })
  @Transform(trimStringItems)
  @IsArray()
  @ArrayMaxSize(MAX_DRAFT_QUERIES)
  @IsString({ each: true })
  @Length(MIN_DRAFT_QUERY_LENGTH, MAX_DRAFT_QUERY_LENGTH, { each: true })
  queries: string[];

  @ApiPropertyOptional({ type: JobSearchFiltersDto, default: {} })
  @IsOptional()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters?: JobSearchFiltersDto;

  @ApiPropertyOptional({
    enum: [...FEED_SORTS],
    description: 'Absent: keep the current draft sort',
  })
  @IsOptional()
  @IsIn(FEED_SORTS)
  sort?: FeedSort;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_SEARCH_LOCATIONS,
    description: `ISO 3166-1 alpha-2 codes, any case (uppercased, repeats dropped), at most ${MAX_SEARCH_LOCATIONS}; unknown codes are rejected. Absent: keep the current draft Locations.`,
    example: ['AR', 'BR'],
  })
  @IsOptional()
  @Transform(toCountryCodes)
  @IsArray()
  @ArrayMaxSize(MAX_SEARCH_LOCATIONS)
  @IsIn(ISO_COUNTRY_CODES, {
    each: true,
    message: 'each location must be an ISO 3166-1 alpha-2 country code',
  })
  locations?: string[];
}

/** Longest description of what the user is looking for that a suggestion takes. */
export const MAX_SUGGEST_REQUEST_LENGTH = 300;

/** `POST /dashboard/jobs/search-draft/suggest` body; no body is the same as an empty one. */
export class SuggestQueriesRequestDto {
  @ApiPropertyOptional({
    description:
      'What the user is looking for, in their words ("Describe what you are looking for"); the suggestions follow it and the profile. Trimmed; absent or blank: from the profile alone.',
    maxLength: MAX_SUGGEST_REQUEST_LENGTH,
    example: 'remote fintech backend roles',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Length(0, MAX_SUGGEST_REQUEST_LENGTH)
  request?: string;
}

/** `POST /dashboard/jobs/queries/build` body (contract 3.2 `BuildQueriesRequest`). */
export class BuildQueriesRequestDto {
  @ApiPropertyOptional({ enum: [...BUILD_QUERIES_MODES], default: 'seed' })
  @IsOptional()
  @IsIn(BUILD_QUERIES_MODES)
  mode?: BuildQueriesMode;
}
