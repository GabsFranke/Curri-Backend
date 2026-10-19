import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import { toCountryCodes, toTermItems } from '../../../dto/dto-transforms';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';
import { ISO_COUNTRY_CODES } from '../../../shared/countries/countries.util';
import {
  MAX_DRAFT_QUERIES,
  MAX_DRAFT_QUERY_LENGTH,
  MAX_SEARCH_LOCATIONS,
  MIN_DRAFT_QUERY_LENGTH,
} from '../../draft/dto/draft.dto';

/**
 * The filters the board has none of (`JobBoardFeedQueryDto` rejects them):
 * the user's seen, applied and match filters, and the sources.
 */
export const BOARD_IMPORT_OMITTED_FILTERS = [
  'hideViewed',
  'hideApplied',
  'matchTiers',
  'sources',
] as const;

/**
 * `POST /dashboard/jobs/feed/board-import` body: the public board's search
 * whose jobs come into the inbox, flat: its words (`q`), its Location
 * (`where`) and its filters, the `JobSearchFilters` fields the board has
 * (as JSON: arrays and booleans). Any other field is rejected with 400.
 * Empty: the board's latest jobs.
 */
export class BoardImportRequestDto extends OmitType(
  JobSearchFiltersDto,
  BOARD_IMPORT_OMITTED_FILTERS,
) {
  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_DRAFT_QUERIES,
    description: `The board's search words, as its \`q\`: each trimmed (whitespace collapsed), ${MIN_DRAFT_QUERY_LENGTH} to ${MAX_DRAFT_QUERY_LENGTH} chars, repeats dropped regardless of case. Absent or empty: the latest jobs.`,
    example: ['react developer'],
  })
  @IsOptional()
  @Transform(toTermItems)
  @IsArray()
  @ArrayMaxSize(MAX_DRAFT_QUERIES)
  @IsString({ each: true })
  @Length(MIN_DRAFT_QUERY_LENGTH, MAX_DRAFT_QUERY_LENGTH, { each: true })
  q?: string[];

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_SEARCH_LOCATIONS,
    description: `The board's Location, as its \`where\`: ISO 3166-1 alpha-2 codes, any case (uppercased, repeats dropped), at most ${MAX_SEARCH_LOCATIONS}. Each search word runs once per country.`,
    example: ['AR'],
  })
  @IsOptional()
  @Transform(toCountryCodes)
  @IsArray()
  @ArrayMaxSize(MAX_SEARCH_LOCATIONS)
  @IsIn(ISO_COUNTRY_CODES, {
    each: true,
    message: 'each value of where must be an ISO 3166-1 alpha-2 country code',
  })
  where?: string[];
}

/** `POST /dashboard/jobs/feed/board-import` response. */
export class BoardImportResponseDto {
  @ApiProperty({
    description:
      'Postings that entered the inbox (those already in it are left as they are)',
  })
  added: number;
}
