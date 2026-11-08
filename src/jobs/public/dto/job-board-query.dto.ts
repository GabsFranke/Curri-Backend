import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import {
  MAX_DRAFT_QUERIES,
  MAX_DRAFT_QUERY_LENGTH,
  MAX_SEARCH_LOCATIONS,
  MIN_DRAFT_QUERY_LENGTH,
} from '../../dashboard/draft/dto/draft.dto';
import {
  FeedItemDto,
  FeedQueryDto,
  FeedStackDto,
} from '../../dashboard/feed/dto/feed.dto';
import { SalaryOptionsQueryDto } from '../../dashboard/feed/dto/salary-options.dto';
import {
  toCountryCodeQueryList,
  toRepeatedTermList,
} from '../../dto/dto-transforms';
import { ISO_COUNTRY_CODES } from '../../shared/countries/countries.util';

/**
 * Sorts of the public board: `found` (posted date, else the date Curri
 * first saw the job; default), `posted` (posted date, undated last) and
 * `relevance` (the order the job sites returned a search's jobs; without
 * search words, `found`).
 */
export const JOB_BOARD_SORTS = ['found', 'posted', 'relevance'] as const;
export type JobBoardSort = (typeof JOB_BOARD_SORTS)[number];

/** The search of a board request: its words and Location countries. */
export class JobBoardSearchQueryDto {
  @ApiPropertyOptional({
    description: `Search words, the key repeated for each: 0 to ${MAX_DRAFT_QUERIES}, each trimmed (whitespace collapsed), ${MIN_DRAFT_QUERY_LENGTH} to ${MAX_DRAFT_QUERY_LENGTH} chars, repeats dropped regardless of case. Absent: the latest jobs.`,
    type: [String],
    maxItems: MAX_DRAFT_QUERIES,
    example: ['react developer'],
  })
  @IsOptional()
  @Transform(toRepeatedTermList)
  @IsArray()
  @ArrayMaxSize(MAX_DRAFT_QUERIES)
  @IsString({ each: true })
  @Length(MIN_DRAFT_QUERY_LENGTH, MAX_DRAFT_QUERY_LENGTH, { each: true })
  q?: string[];

  @ApiPropertyOptional({
    description: `Comma-separated ISO 3166-1 alpha-2 codes, any case, at most ${MAX_SEARCH_LOCATIONS}: each search word runs once per country. Without search words it only sets the default currency of salary-options.`,
    type: String,
    example: 'AR,BR',
  })
  @IsOptional()
  @Transform(toCountryCodeQueryList)
  @IsArray()
  @ArrayMaxSize(MAX_SEARCH_LOCATIONS)
  @IsIn(ISO_COUNTRY_CODES, {
    each: true,
    message: 'each value of where must be an ISO country code',
  })
  where?: string[];
}

/**
 * `GET /job-board/feed` query string: the dashboard feed's query
 * (`FeedQueryDto`) without the user's view, seen, applied and match
 * filters and without sources, plus the search (`q`, `where`). Those
 * fields, and `sort=match`, are rejected with 400.
 */
export class JobBoardFeedQueryDto extends IntersectionType(
  OmitType(FeedQueryDto, [
    'view',
    'hideViewed',
    'hideApplied',
    'matchTiers',
    'sources',
    'sort',
  ] as const),
  JobBoardSearchQueryDto,
) {
  @ApiPropertyOptional({ enum: [...JOB_BOARD_SORTS], default: 'found' })
  @IsOptional()
  @IsIn(JOB_BOARD_SORTS)
  sort?: JobBoardSort;
}

/**
 * `GET /job-board/feed/facets` query string: the search, plus the feed's
 * `remote`, which only shapes a search (as it does the feed's), so the
 * facets count the feed's base and join its running calls. The counts are
 * never filtered by it.
 */
export class JobBoardFacetsQueryDto extends IntersectionType(
  JobBoardSearchQueryDto,
  PickType(FeedQueryDto, ['remote'] as const),
) {}

/**
 * `GET /job-board/salary-options` query string: the dashboard's, plus
 * `where`, whose first country sets the default currency.
 */
export class JobBoardSalaryOptionsQueryDto extends IntersectionType(
  SalaryOptionsQueryDto,
  PickType(JobBoardSearchQueryDto, ['where'] as const),
) {}

/** How complete a board answer is. */
export class JobBoardSearchStateDto {
  @ApiProperty({
    description:
      'true while some job sites are still being asked: ask again in a few seconds and the list grows',
  })
  pending: boolean;

  @ApiProperty({
    description:
      'Nothing is pending and some job sites did not answer, so the results may be incomplete',
  })
  degraded: boolean;

  @ApiProperty({
    description:
      'Nothing is pending, some job sites did not answer and none did',
  })
  unavailable: boolean;
}

/** `GET /job-board/feed` response. */
export class JobBoardFeedResponseDto {
  @ApiProperty({
    type: [FeedItemDto],
    description:
      "Stacked: every held job of the page's stacks, each stack's jobs together and in order. Each item has a neutral state and no match.",
  })
  items: FeedItemDto[];

  @ApiProperty({
    description: 'Jobs matching the search and filters, before paging',
  })
  total: number;

  @ApiProperty({ description: '1-based' })
  page: number;

  @ApiProperty()
  limit: number;

  @ApiProperty({ description: 'Stacked: more stacks after this page' })
  hasMore: boolean;

  @ApiPropertyOptional({
    type: [FeedStackDto],
    description:
      'Only when stacked (stack=true): the stacks of the page, each placed where its first job falls under the sort',
  })
  stacks?: FeedStackDto[];

  @ApiPropertyOptional({
    description: 'Only when stacked (stack=true): stacks matching the filters',
  })
  stackTotal?: number;

  @ApiProperty({ type: JobBoardSearchStateDto })
  search: JobBoardSearchStateDto;

  @ApiProperty({
    description:
      'Jobs the list draws from: the base set (the latest jobs, or what a search found), duplicates dropped, before filters; at most 2,000',
  })
  baseTotal: number;

  @ApiProperty({
    description:
      'More jobs match than the base set holds (2,000): the list has only the newest, or the first a search found, and total counts within those',
  })
  baseCapped: boolean;
}

/** `GET /job-board/stats` response: the whole board, as a visitor can find it. */
export class JobBoardStatsResponseDto {
  @ApiProperty({
    description:
      'Open jobs a visitor can find: public-board sources, with a description, and not expired, whenever they were posted. Jobs on two sites count twice.',
  })
  jobs: number;

  @ApiProperty({
    description:
      'Distinct companies of those jobs, by company stack key (case, accents, punctuation and trailing legal words ignored; placeholders such as "Confidential" are no company)',
  })
  companies: number;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'The oldest last run of the company job board sites that are warm: when the boards were last all checked. Null when no site is warm.',
  })
  checkedAt: string | null;

  @ApiProperty({
    format: 'date-time',
    description: 'When these numbers were counted (kept up to 30 min)',
  })
  computedAt: string;

  @ApiProperty({
    type: [Number],
    minItems: 60,
    maxItems: 60,
    description:
      'The visible jobs by age in days: index d counts the jobs posted (else first seen) d days ago, 0 to 59 (a future date counts as 0, older jobs are left out). Always 60 entries.',
  })
  ageHistogram: number[];

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { US: 120, DE: 45 },
    description:
      'The visible jobs placed in a country, by uppercase ISO 3166-1 alpha-2 code: an on-site job sits in its country, a remote job restricted to exactly one country sits there. Countries with no jobs are absent. With `placeless`, adds up to `jobs`.',
  })
  countries: Record<string, number>;

  @ApiProperty({
    description:
      'The visible jobs with no single place: remote worldwide, remote with unknown scope, remote restricted to several or no countries, on-site with no country, or a code that is not two letters A to Z',
  })
  placeless: number;
}

/** `GET /job-board/postings/:postingId` response. */
export class JobBoardPostingResponseDto {
  @ApiProperty({
    type: FeedItemDto,
    description: 'item.job.description is the full text',
  })
  item: FeedItemDto;
}

/** `GET /job-board/sitemap` response. */
export class JobBoardSitemapResponseDto {
  @ApiProperty({
    description:
      'Job pages the sitemap lists: postings of a source whose terms allow syndication, with their full text, not expired and posted at most 90 days ago (or undated)',
  })
  count: number;

  @ApiProperty({
    description:
      'Job pages per sitemap page: pages 0 to ceil(count / pageSize) - 1 exist',
    example: 45000,
  })
  pageSize: number;
}

/** One job page of a sitemap page. */
export class JobBoardSitemapUrlDto {
  @ApiProperty({ example: 'greenhouse' })
  source: string;

  @ApiProperty({
    description: "The provider's external job id, not URL-encoded",
    example: 'acme-4012345',
  })
  externalId: string;

  @ApiProperty({
    format: 'date-time',
    description: 'When the posting was last written (`updated_at`)',
  })
  lastModified: string;
}

/** `GET /job-board/sitemap/:page` response. */
export class JobBoardSitemapPageResponseDto {
  @ApiProperty({
    type: [JobBoardSitemapUrlDto],
    description:
      "The job pages of this page, at most 50,000 (Google's limit), by posting id; empty for a page past the last",
  })
  urls: JobBoardSitemapUrlDto[];
}
