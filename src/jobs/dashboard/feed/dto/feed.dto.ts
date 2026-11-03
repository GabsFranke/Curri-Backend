import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import {
  emptyAsAbsent,
  splitCommaList,
  toBooleanFlag,
  toCountryCodeQueryList,
  toCurrencyCode,
  trimString,
} from '../../../dto/dto-transforms';
import { JobListingDto } from '../../../dto/job-listing.dto';
import {
  JobMatchScoreDto,
  OUTDATED_REASONS,
  type OutdatedReason,
} from '../../../dto/job-match-score.dto';
import { JOB_SOURCE_PATTERN } from '../../../dto/job-ref.dto';
import {
  CURRENCY_CODE_PATTERN,
  DATE_POSTED_VALUES,
  ELIGIBLE_COUNTRIES_DESCRIPTION,
  EMPLOYMENT_TYPES,
  FilterTerms,
  MATCH_TIER_FILTERS,
  MAX_ELIGIBLE_COUNTRIES,
  MAX_FILTER_SOURCES,
  MAX_SALARY_FILTER,
  MAX_YEARS_EXPERIENCE_FILTER,
  SALARY_FILTER_PERIODS,
} from '../../../dto/job-search-filters.dto';
import type { SalaryFilterPeriod } from '../../../dto/job-search-filters.dto';
import { ISO_COUNTRY_CODES } from '../../../shared/countries/countries.util';
import {
  CUSTOM_DESCRIPTION_MAX_CHARS,
  CUSTOM_DESCRIPTION_MIN_CHARS,
  cleanCustomDescription,
} from '../../core/custom-description.util';
import type {
  DatePosted,
  EmploymentType,
  MatchTierFilter,
} from '../../../dto/job-search-filters.dto';
import { SENIORITY_LEVELS } from '../../../shared/types/job-requirements.types';
import type { SeniorityLevel } from '../../../shared/types/job-requirements.types';
import { SENIORITIES } from '../../../types/job-search.types';
import type { Seniority } from '../../../types/job-search.types';

/**
 * Feed sort orders (contract 3.1 `FeedSort`):
 * - `found`: newest found first (default)
 * - `posted`: newest posted first
 * - `match`: best match first, unscored last
 * - `relevance`: latest run first, in provider order
 */
export const FEED_SORTS = ['found', 'posted', 'match', 'relevance'] as const;
export type FeedSort = (typeof FEED_SORTS)[number];

/** Default feed sort, also the draft sort of a user who never saved one. */
export const DEFAULT_FEED_SORT: FeedSort = 'found';

/** Feed views (contract 3.1 `FeedView`). */
export const FEED_VIEWS = ['all', 'saved', 'applied', 'hidden'] as const;
export type FeedView = (typeof FEED_VIEWS)[number];

/** Highest feed page (the frontend pagination cap). */
export const MAX_FEED_PAGE = 50;

/** Largest feed page size. */
export const MAX_FEED_LIMIT = 50;

/** Feed page size when `limit` is absent. */
export const DEFAULT_FEED_LIMIT = 20;

/** Jobs of each stack a stacked feed page holds (the first ones). */
export const STACK_HELD_ITEMS = 5;

/** Most sources one feed request may filter on. */
export const MAX_FEED_SOURCES = MAX_FILTER_SOURCES;

/** Whether a value is a {@link FeedSort}. */
export function isFeedSort(value: unknown): value is FeedSort {
  return (FEED_SORTS as readonly unknown[]).includes(value);
}

/**
 * `GET /dashboard/jobs/feed` query string (filters contract 2.3): the view,
 * sort and paging plus the flattened `JobSearchFilters`. Booleans are
 * `'true'`/`'false'`, enum lists and `sources` are comma-separated, and
 * free-text lists are repeated keys. Absent fields take the defaults
 * documented on each property.
 */
export class FeedQueryDto {
  @ApiPropertyOptional({
    enum: [...FEED_VIEWS],
    default: 'all',
    description:
      "all = the jobs of the user's newest search run (a board import counts as one; every job when the user never searched), neither hidden nor applied; saved, applied, hidden = the jobs with that mark, whatever search found them",
  })
  @IsOptional()
  @IsIn(FEED_VIEWS)
  view?: FeedView;

  @ApiPropertyOptional({ enum: [...FEED_SORTS], default: DEFAULT_FEED_SORT })
  @IsOptional()
  @IsIn(FEED_SORTS)
  sort?: FeedSort;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_FEED_PAGE, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_FEED_PAGE)
  page?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_FEED_LIMIT,
    default: DEFAULT_FEED_LIMIT,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_FEED_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    description: "'true' = remote only, 'false' = on-site only",
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  remote?: boolean;

  @ApiPropertyOptional({
    description:
      'Comma-separated employment types (posting employment_type IN list)',
    type: String,
    example: 'FULLTIME,CONTRACTOR',
  })
  @IsOptional()
  @Transform(splitCommaList)
  @IsArray()
  @ArrayMaxSize(EMPLOYMENT_TYPES.length)
  @IsIn(EMPLOYMENT_TYPES, { each: true })
  employmentTypes?: EmploymentType[];

  @ApiPropertyOptional({
    description: `Comma-separated seniorities (${SENIORITIES.join(', ')}); unclassified postings count as mid`,
    type: String,
    example: 'entry,mid',
  })
  @IsOptional()
  @Transform(splitCommaList)
  @IsArray()
  @ArrayMaxSize(SENIORITIES.length)
  @IsIn(SENIORITIES, { each: true })
  seniorities?: Seniority[];

  @ApiPropertyOptional({
    description:
      'Keep postings asking for at most this many years of experience, and postings that state none',
    minimum: 0,
    maximum: MAX_YEARS_EXPERIENCE_FILTER,
  })
  @IsOptional()
  @Transform(emptyAsAbsent)
  @IsInt()
  @Min(0)
  @Max(MAX_YEARS_EXPERIENCE_FILTER)
  maxYearsExperience?: number;

  @ApiPropertyOptional({
    description:
      'Minimum salary in salaryCurrency (default USD) per salaryPeriod (default year), converted to annual USD (x12 for month, then daily exchange rates): COALESCE(salary_max_usd, salary_min_usd) >= value; postings that list no salary, or one that cannot be converted, are kept (salaryRequired drops those that list none)',
    minimum: 0,
    maximum: MAX_SALARY_FILTER,
  })
  @IsOptional()
  @Transform(emptyAsAbsent)
  @IsInt()
  @Min(0)
  @Max(MAX_SALARY_FILTER)
  salaryMin?: number;

  @ApiPropertyOptional({
    description:
      'ISO 4217 code salaryMin is in; one with an exchange rate (GET salary-options lists them), else 400 UNKNOWN_CURRENCY. Default USD.',
    example: 'ARS',
  })
  @IsOptional()
  @Transform(toCurrencyCode)
  @IsString()
  @Matches(CURRENCY_CODE_PATTERN, {
    message: 'salaryCurrency must be an ISO 4217 code',
  })
  salaryCurrency?: string;

  @ApiPropertyOptional({
    description: 'The period salaryMin is per. Default year.',
    enum: [...SALARY_FILTER_PERIODS],
  })
  @IsOptional()
  @IsIn(SALARY_FILTER_PERIODS)
  salaryPeriod?: SalaryFilterPeriod;

  @ApiPropertyOptional({
    description: "'true' = only postings that list a salary",
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  salaryRequired?: boolean;

  @ApiPropertyOptional({
    enum: [...DATE_POSTED_VALUES],
    description:
      'Posted within 1, 3, 7, 14 or 30 days (postings without a date excluded), or any. Absent: view all keeps postings posted in the last 60 days or without a date; other views have no limit.',
  })
  @IsOptional()
  @IsIn(DATE_POSTED_VALUES)
  datePosted?: DatePosted;

  @ApiPropertyOptional({
    description: '\'true\' = drop "may be closed" postings',
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  hideStale?: boolean;

  @ApiPropertyOptional({
    description: "'true' = drop postings the user opened (view all only)",
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  hideViewed?: boolean;

  @ApiPropertyOptional({
    description:
      'No effect: view all already leaves applied postings out. Still accepted so older clients that send it are not refused.',
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  hideApplied?: boolean;

  @ApiPropertyOptional({
    description:
      'Comma-separated stored match tiers (strong, moderate, weak) and unscored (no stored score)',
    type: String,
    example: 'strong,unscored',
  })
  @IsOptional()
  @Transform(splitCommaList)
  @IsArray()
  @ArrayMaxSize(MATCH_TIER_FILTERS.length)
  @IsIn(MATCH_TIER_FILTERS, { each: true })
  matchTiers?: MatchTierFilter[];

  @FilterTerms('Title matches ANY term', 'query')
  titleIncludes?: string[];

  @FilterTerms('Title matches NO term', 'query')
  titleExcludes?: string[];

  @FilterTerms('Title or description matches ANY term', 'query')
  keywordIncludes?: string[];

  @FilterTerms('Neither title nor description matches any term', 'query')
  keywordExcludes?: string[];

  @FilterTerms('Company matches ANY term', 'query')
  companies?: string[];

  @FilterTerms('Company matches NO term', 'query')
  excludeCompanies?: string[];

  @FilterTerms('Location matches ANY term', 'query')
  locations?: string[];

  @ApiPropertyOptional({
    description: `Comma-separated. ${ELIGIBLE_COUNTRIES_DESCRIPTION}`,
    type: String,
    example: 'AR,BR',
  })
  @IsOptional()
  @Transform(toCountryCodeQueryList)
  @IsArray()
  @ArrayMaxSize(MAX_ELIGIBLE_COUNTRIES)
  @IsIn(ISO_COUNTRY_CODES, {
    each: true,
    message: 'each value of eligibleCountries must be an ISO country code',
  })
  eligibleCountries?: string[];

  @ApiPropertyOptional({
    description: "'true' = drop remote postings open worldwide",
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  excludeWorldwide?: boolean;

  @ApiPropertyOptional({
    description:
      "'true' = with eligibleCountries, also keep remote postings whose reach is unknown",
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  includeUnknownReach?: boolean;

  @ApiPropertyOptional({
    description: `Comma-separated provider source ids, at most ${MAX_FEED_SOURCES}`,
    type: String,
    example: 'himalayas,jobicy',
  })
  @IsOptional()
  @Transform(splitCommaList)
  @IsArray()
  @ArrayMaxSize(MAX_FEED_SOURCES)
  @IsString({ each: true })
  @Matches(JOB_SOURCE_PATTERN, {
    each: true,
    message: 'each source must be a lowercase provider id',
  })
  sources?: string[];

  @ApiPropertyOptional({
    description: `'true' = stack the jobs by company (view all without a companies filter; ignored otherwise, and with stackKey): page, limit and hasMore count stacks, each holding its first ${STACK_HELD_ITEMS} jobs (see stacks and stackTotal)`,
    type: String,
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  stack?: boolean;

  @ApiPropertyOptional({
    description:
      "The rest of one stack (view all only; ignored otherwise): the jobs whose stack key is this stacks[].key, as a flat page (no stacks) under the same filters, sort and paging. Exact key match: 'EPAM Systems, Inc.' and 'EPAM Systems' share one key, 'EPAM Systems Poland' has its own.",
    example: 'epam systems',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  stackKey?: string;
}

/** The user's state of one posting (contract 3.1 `JobState`). */
export class JobStateDto {
  @ApiProperty({ format: 'date-time' })
  firstFoundAt: string;

  @ApiProperty({ format: 'date-time' })
  lastFoundAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  seenAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  savedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  hiddenAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  appliedAt: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'null when never tailored or that CV no longer exists',
  })
  tailoredCvId: string | null;

  @ApiProperty({
    description:
      'true when the user pasted the full description (PUT postings/:postingId/description); it replaces the posting description for scoring and tailoring',
  })
  hasCustomDescription: boolean;
}

/**
 * The extracted requirements of a posting (skill chips): the requirements
 * cache entry of the text that is, or will be, scored (the description the
 * user pasted, when there is one).
 */
export class JobRequirementsDto {
  @ApiProperty({ type: [String], description: 'Most important first' })
  mustHaveSkills: string[];

  @ApiProperty({ type: [String] })
  niceToHaveSkills: string[];

  @ApiProperty({ description: '0 = not stated' })
  minYearsExperience: number;

  @ApiProperty({ enum: [...SENIORITY_LEVELS] })
  seniority: SeniorityLevel;
}

/** A feed item's place in the user's match runs. */
export const FEED_SCORING_STATES = ['queued', 'scoring'] as const;
export type FeedScoringState = (typeof FEED_SCORING_STATES)[number];

/** One posting in the user's feed (contract 3.1 `FeedItem`). */
export class FeedItemDto {
  @ApiProperty({
    format: 'uuid',
    description: 'job_postings id: the dashboard identity of the posting',
  })
  postingId: string;

  @ApiProperty({
    type: JobListingDto,
    description: 'Feed: description snippet. Detail: full description.',
  })
  job: JobListingDto;

  @ApiProperty({ type: JobStateDto })
  state: JobStateDto;

  @ApiProperty({
    description:
      "Entered the feed with the user's newest search run, never opened, neither hidden nor applied",
  })
  isNew: boolean;

  @ApiProperty({
    description:
      '"May be closed": posted more than 90 days ago, or past its expiry date',
  })
  isStale: boolean;

  @ApiProperty({ type: JobMatchScoreDto, nullable: true })
  match: JobMatchScoreDto | null;

  @ApiProperty({
    description:
      'The score may be outdated (outdatedReason is not null); always false when match is null',
  })
  scoreOutdated: boolean;

  @ApiProperty({
    enum: [...OUTDATED_REASONS],
    nullable: true,
    description:
      'Why the score may be outdated. profile: the profile changed since. description: the content scored changed (a pasted description). scorer: an earlier scorer or format. Null when it is not outdated or match is null. Nothing re-scores by itself.',
  })
  outdatedReason: OutdatedReason | null;

  @ApiProperty({
    description:
      "The job can be scored: its description for the user (the pasted one, else the posting's) is long enough, and it is not only the source's short excerpt (descriptionComplete false) without a pasted full description. When false, the card's Score answers 422 DESCRIPTION_TOO_SHORT and every selection leaves the job out; pasting the full description makes it true.",
  })
  scorable: boolean;

  @ApiProperty({
    type: JobRequirementsDto,
    nullable: true,
    description:
      'Present exactly when a fresh model extraction of the text to score is cached (so scoring it is cheap); null otherwise',
  })
  requirements: JobRequirementsDto | null;

  @ApiProperty({
    enum: [...FEED_SCORING_STATES],
    nullable: true,
    description:
      'queued: waiting in a queued match run; scoring: in the running run and not scored by it yet; null: neither',
  })
  scoring: FeedScoringState | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The match run of scoring; null when scoring is null',
  })
  scoringRunId: string | null;
}

/** Feed badge counts (contract 3.1 `FeedCounts`), independent of view and filters. */
export class FeedCountsDto {
  @ApiProperty({ description: 'Postings with isNew = true' })
  new: number;

  @ApiProperty()
  saved: number;

  @ApiProperty()
  applied: number;

  @ApiProperty()
  hidden: number;
}

/** One company's jobs on a stacked feed page. */
export class FeedStackDto {
  @ApiProperty({
    description:
      "The company key (case, accents, punctuation and trailing legal words ignored), or posting:<postingId> for a job whose company is blank or a placeholder such as 'Unknown Company' (a stack of one). Pass it as stackKey to read the rest of the stack.",
    example: 'mercado libre',
  })
  key: string;

  @ApiProperty({ description: "The first job's company, as posted" })
  company: string;

  @ApiProperty({
    description: "The stack's jobs matching view and filters, held or not",
  })
  total: number;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: `The stack's first jobs in sort order, at most ${STACK_HELD_ITEMS}; each is in items`,
  })
  postingIds: string[];
}

/** `GET /dashboard/jobs/feed` response (contract 3.1 `FeedResponse`). */
export class FeedResponseDto {
  @ApiProperty({
    type: [FeedItemDto],
    description:
      "Stacked: every held job of the page's stacks, each stack's jobs together and in order",
  })
  items: FeedItemDto[];

  @ApiProperty({ description: 'Rows matching view and filters, before paging' })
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
    description:
      'Only when stacked (stack=true): stacks matching view and filters',
  })
  stackTotal?: number;

  @ApiProperty({ type: FeedCountsDto })
  counts: FeedCountsDto;
}

/** Most values {@link FeedFacetsResponseDto} lists per text facet. */
export const MAX_FACET_VALUES = 100;

/** `GET /dashboard/jobs/feed/facets` query string. */
export class FeedFacetsQueryDto {
  @ApiPropertyOptional({
    enum: [...FEED_VIEWS],
    default: 'all',
    description:
      "all = the jobs of the user's newest search run (a board import counts as one; every job when the user never searched), neither hidden nor applied; saved, applied, hidden = the jobs with that mark, whatever search found them",
  })
  @IsOptional()
  @IsIn(FEED_VIEWS)
  view?: FeedView;
}

/** Rows of the view by remoteness. */
export class FeedFacetWorkplaceDto {
  @ApiProperty({ description: 'is_remote = true' })
  remote: number;

  @ApiProperty({ description: 'is_remote = false' })
  onsite: number;
}

/** Rows of the view per known employment type (every key present). */
export class FeedFacetEmploymentTypesDto implements Record<
  EmploymentType,
  number
> {
  @ApiProperty()
  FULLTIME: number;

  @ApiProperty()
  PARTTIME: number;

  @ApiProperty()
  CONTRACTOR: number;

  @ApiProperty()
  INTERN: number;
}

/** Rows of the view per seniority (every key present). */
export class FeedFacetSenioritiesDto implements Record<Seniority, number> {
  @ApiProperty()
  intern: number;

  @ApiProperty()
  entry: number;

  @ApiProperty({ description: 'Includes postings not classified yet' })
  mid: number;

  @ApiProperty()
  senior: number;

  @ApiProperty()
  lead: number;

  @ApiProperty()
  director: number;
}

/** Rows of the view per stored match tier (every key present). */
export class FeedFacetMatchTiersDto implements Record<MatchTierFilter, number> {
  @ApiProperty()
  strong: number;

  @ApiProperty()
  moderate: number;

  @ApiProperty()
  weak: number;

  @ApiProperty({ description: 'No stored score' })
  unscored: number;
}

/** One value of a text facet and how many rows of the view have it. */
export class FeedFacetValueDto {
  @ApiProperty({ description: 'The value as stored on the posting' })
  value: string;

  @ApiProperty()
  count: number;
}

/**
 * `GET /dashboard/jobs/feed/facets` response (filters contract 2.5): counts
 * over every row of the view, with only the view condition applied (no
 * filters, no date rule).
 */
export class FeedFacetsResponseDto {
  @ApiProperty({ description: 'Rows of the view' })
  total: number;

  @ApiProperty({ type: FeedFacetWorkplaceDto })
  workplace: FeedFacetWorkplaceDto;

  @ApiProperty({ type: FeedFacetEmploymentTypesDto })
  employmentTypes: FeedFacetEmploymentTypesDto;

  @ApiProperty({ type: FeedFacetSenioritiesDto })
  seniorities: FeedFacetSenioritiesDto;

  @ApiProperty({ description: 'Rows whose posting lists a min or max salary' })
  withSalary: number;

  @ApiProperty({ type: FeedFacetMatchTiersDto })
  matchTiers: FeedFacetMatchTiersDto;

  @ApiProperty({
    type: [FeedFacetValueDto],
    description: `Top ${MAX_FACET_VALUES} companies by count desc, then value asc; '' excluded`,
  })
  companies: FeedFacetValueDto[];

  @ApiProperty({
    type: [FeedFacetValueDto],
    description: `Top ${MAX_FACET_VALUES} locations by count desc, then value asc; '', 'Remote' and 'Location not specified' (any case) excluded`,
  })
  locations: FeedFacetValueDto[];

  @ApiProperty({
    type: [FeedFacetValueDto],
    description: `ISO country codes: remote postings restricted to each listed country plus on-site postings per country. Top ${MAX_FACET_VALUES} by count desc, then code asc.`,
  })
  countries: FeedFacetValueDto[];

  @ApiProperty({ description: 'Remote postings open worldwide' })
  worldwide: number;

  @ApiProperty({
    description: 'Remote postings whose reach is unknown (no provider data)',
  })
  reachUnknown: number;
}

/** `GET /dashboard/jobs/postings/:postingId` response (contract 3.1 `PostingDetailResponse`). */
export class PostingDetailResponseDto {
  @ApiProperty({
    type: FeedItemDto,
    description: 'item.job.description is the full text',
  })
  item: FeedItemDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The full description the user pasted for this posting (only here, not in feed pages); null when none',
  })
  customDescription: string | null;
}

/** `PUT /dashboard/jobs/postings/:postingId/description` body. */
export class PutPostingDescriptionRequestDto {
  @ApiProperty({
    description: `The full job description, pasted from the original posting. Trimmed and stripped of control characters, then ${CUSTOM_DESCRIPTION_MIN_CHARS} to ${CUSTOM_DESCRIPTION_MAX_CHARS} characters.`,
    minLength: CUSTOM_DESCRIPTION_MIN_CHARS,
    maxLength: CUSTOM_DESCRIPTION_MAX_CHARS,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? cleanCustomDescription(value) : value,
  )
  @IsString()
  @Length(CUSTOM_DESCRIPTION_MIN_CHARS, CUSTOM_DESCRIPTION_MAX_CHARS)
  text: string;
}

/** Response of every posting state mutation (contract 3.1 `JobStateResponse`). */
export class JobStateResponseDto {
  @ApiProperty({ format: 'uuid' })
  postingId: string;

  @ApiProperty({ type: JobStateDto })
  state: JobStateDto;
}

/**
 * `POST /dashboard/jobs/postings/:postingId/tailor` body (contract 3.2
 * `TailorCvRequest`). Exactly one of `templateId` and `cvId`.
 */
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

  @ApiPropertyOptional({
    description:
      'true = skip the reuse check and always write (new CV or the given cvId)',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  forceNew?: boolean;
}

/** Job fields written to the CV. */
export class TailoredJobDto {
  @ApiProperty()
  jobTitle: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty({
    description: 'Full plain-text description, at most 20000 chars',
  })
  jobDescription: string;

  @ApiProperty({ description: "'' when the posting has no URL" })
  jobPostUrl: string;
}

/** `POST /dashboard/jobs/postings/:postingId/tailor` response (contract 3.1 `TailorCvResponse`). */
export class TailorCvResponseDto {
  @ApiProperty({ format: 'uuid' })
  cvId: string;

  @ApiProperty()
  cvName: string;

  @ApiProperty({ description: 'true = new CV created from the template' })
  created: boolean;

  @ApiProperty({
    description:
      'true = the existing tailored CV was returned and nothing was written',
  })
  reused: boolean;

  @ApiProperty({ type: TailoredJobDto })
  job: TailoredJobDto;
}
