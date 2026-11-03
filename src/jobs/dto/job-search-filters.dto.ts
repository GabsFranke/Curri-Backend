import { applyDecorators } from '@nestjs/common';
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
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ISO_COUNTRY_CODES } from '../shared/countries/countries.util';
import { SENIORITIES } from '../types/job-search.types';
import type { MatchTier, Seniority } from '../types/job-search.types';
import {
  emptyAsAbsent,
  toBooleanFlag,
  toCountryCodes,
  toCurrencyCode,
  toRepeatedTermList,
  toTermItems,
} from './dto-transforms';
import { JOB_SOURCE_PATTERN } from './job-ref.dto';

/** Periods a salary filter amount may be per. */
export const SALARY_FILTER_PERIODS = ['month', 'year'] as const;
export type SalaryFilterPeriod = (typeof SALARY_FILTER_PERIODS)[number];

/** An ISO 4217 currency code, uppercase. */
export const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

/** Every {@link MatchTier}, for validation and Swagger. */
export const MATCH_TIERS: readonly MatchTier[] = ['strong', 'moderate', 'weak'];

/** Match tier filter values: a stored tier, or `unscored` (no stored score). */
export const MATCH_TIER_FILTERS = [...MATCH_TIERS, 'unscored'] as const;
export type MatchTierFilter = (typeof MATCH_TIER_FILTERS)[number];

/** Posting employment types the filters and facets know. */
export const EMPLOYMENT_TYPES = [
  'FULLTIME',
  'PARTTIME',
  'CONTRACTOR',
  'INTERN',
] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/**
 * Date posted windows: posted within 1, 3, 7, 14 or 30 days, or `any` (no
 * limit). An explicit window excludes postings without a posted date.
 */
export const DATE_POSTED_VALUES = [
  'day',
  '3days',
  'week',
  '2weeks',
  'month',
  'any',
] as const;
export type DatePosted = (typeof DATE_POSTED_VALUES)[number];

/** Days of each explicit {@link DatePosted} window. */
export const DATE_POSTED_DAYS: Record<Exclude<DatePosted, 'any'>, number> = {
  day: 1,
  '3days': 3,
  week: 7,
  '2weeks': 14,
  month: 30,
};

/** Highest `maxYearsExperience` filter. */
export const MAX_YEARS_EXPERIENCE_FILTER = 20;

/**
 * Highest `salaryMin` filter (1e12): above any plausible salary in any
 * currency (2,000,000 USD a year is about 1e11 in the weakest ones).
 */
export const MAX_SALARY_FILTER = 1_000_000_000_000;

/** Most terms one free-text filter list may hold. */
export const MAX_FILTER_TERMS = 20;

/** Longest free-text filter term, after trimming. */
export const MAX_FILTER_TERM_LENGTH = 60;

/** Most sources one filter set may hold. */
export const MAX_FILTER_SOURCES = 10;

/** Most countries the `eligibleCountries` filter may hold. */
export const MAX_ELIGIBLE_COUNTRIES = 10;

/** The free-text filter lists, matched as whole words (contract D9). */
export const FILTER_TERM_LISTS = [
  'titleIncludes',
  'titleExcludes',
  'keywordIncludes',
  'keywordExcludes',
  'companies',
  'excludeCompanies',
  'locations',
] as const;
export type FilterTermList = (typeof FILTER_TERM_LISTS)[number];

/** The boolean filter flags. */
export const FILTER_FLAGS = [
  'remote',
  'salaryRequired',
  'hideStale',
  'hideViewed',
  'hideApplied',
  'excludeWorldwide',
  'includeUnknownReach',
] as const;

/**
 * The `eligibleCountries` description shared by the body and query DTOs
 * (location contract 1.6).
 */
export const ELIGIBLE_COUNTRIES_DESCRIPTION = `ISO 3166-1 alpha-2 codes (any case; uppercased, repeats dropped), at most ${MAX_ELIGIBLE_COUNTRIES}. Keeps remote postings restricted to any of them, on-site postings in any of them, and remote postings open worldwide unless excludeWorldwide; remote postings whose reach is unknown match only with includeUnknownReach.`;

/**
 * A free-text filter list: whitespace-collapsed items of 1 to
 * {@link MAX_FILTER_TERM_LENGTH} chars, at most {@link MAX_FILTER_TERMS}
 * after case-insensitive duplicates are dropped.
 *
 * @param source - `body`: a JSON array. `query`: repeated query keys
 * (`?titleExcludes=Senior&titleExcludes=Lead`); a single key is a one-item
 * list and items are never split on commas.
 */
export function FilterTerms(description: string, source: 'body' | 'query') {
  return applyDecorators(
    ApiPropertyOptional({
      description: `${description}. Whole words, case-insensitive. Each item trimmed (whitespace collapsed), 1 to ${MAX_FILTER_TERM_LENGTH} chars, at most ${MAX_FILTER_TERMS} after case-insensitive duplicates are dropped.${source === 'query' ? ' Repeat the key for each item.' : ''}`,
      type: [String],
      maxItems: MAX_FILTER_TERMS,
    }),
    IsOptional(),
    Transform(source === 'query' ? toRepeatedTermList : toTermItems),
    IsArray(),
    ArrayMaxSize(MAX_FILTER_TERMS),
    IsString({ each: true }),
    Length(1, MAX_FILTER_TERM_LENGTH, { each: true }),
  );
}

/**
 * Wire `JobSearchFilters` (filters contract section 1, location contract
 * 1.6): the post-search filters of the draft, saved searches and search
 * runs, nested with `@ValidateNested() @Type(() => JobSearchFiltersDto)`.
 * Every field is optional; absent means no filter. Only `remote: true`
 * reaches a provider; every other field filters the feed in SQL. (The
 * countries a search runs for are its Locations, stored apart.)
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
    description: 'Posting employment_type IN list',
    enum: [...EMPLOYMENT_TYPES],
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(EMPLOYMENT_TYPES.length)
  @IsIn(EMPLOYMENT_TYPES, { each: true })
  employmentTypes?: EmploymentType[];

  @ApiPropertyOptional({
    description:
      'Posting seniority IN list (derived from the title; unclassified postings count as mid)',
    enum: [...SENIORITIES],
    isArray: true,
  })
  @IsOptional()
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
    example: 100000,
  })
  @IsOptional()
  @Transform(emptyAsAbsent)
  @IsInt()
  @Min(0)
  @Max(MAX_SALARY_FILTER)
  salaryMin?: number;

  @ApiPropertyOptional({
    description:
      'ISO 4217 code salaryMin is in (only the format is checked here; the feed answers 400 UNKNOWN_CURRENCY for a code with no exchange rate, GET salary-options lists those with one). Default USD.',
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
    description: 'true = only postings that list a salary',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  salaryRequired?: boolean;

  @ApiPropertyOptional({
    description:
      'Posted within 1, 3, 7, 14 or 30 days (postings without a date excluded), or any. Absent: view all keeps postings posted in the last 60 days or without a date; other views have no limit.',
    enum: [...DATE_POSTED_VALUES],
  })
  @IsOptional()
  @IsIn(DATE_POSTED_VALUES)
  datePosted?: DatePosted;

  @ApiPropertyOptional({
    description: 'true = drop "may be closed" postings',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  hideStale?: boolean;

  @ApiPropertyOptional({
    description: 'true = drop postings the user opened (view all only)',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  hideViewed?: boolean;

  @ApiPropertyOptional({
    description:
      'No effect: view all already leaves applied postings out. Still accepted so older clients that send it are not refused.',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  hideApplied?: boolean;

  @ApiPropertyOptional({
    description: 'Stored match tiers to keep; unscored = no stored score',
    enum: [...MATCH_TIER_FILTERS],
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MATCH_TIER_FILTERS.length)
  @IsIn(MATCH_TIER_FILTERS, { each: true })
  matchTiers?: MatchTierFilter[];

  @FilterTerms('Title matches ANY term', 'body')
  titleIncludes?: string[];

  @FilterTerms('Title matches NO term', 'body')
  titleExcludes?: string[];

  @FilterTerms('Title or description matches ANY term', 'body')
  keywordIncludes?: string[];

  @FilterTerms('Neither title nor description matches any term', 'body')
  keywordExcludes?: string[];

  @FilterTerms('Company matches ANY term', 'body')
  companies?: string[];

  @FilterTerms('Company matches NO term', 'body')
  excludeCompanies?: string[];

  @FilterTerms('Location matches ANY term', 'body')
  locations?: string[];

  @ApiPropertyOptional({
    description: ELIGIBLE_COUNTRIES_DESCRIPTION,
    type: [String],
    maxItems: MAX_ELIGIBLE_COUNTRIES,
    example: ['AR', 'BR'],
  })
  @IsOptional()
  @Transform(toCountryCodes)
  @IsArray()
  @ArrayMaxSize(MAX_ELIGIBLE_COUNTRIES)
  @IsIn(ISO_COUNTRY_CODES, {
    each: true,
    message: 'each value of eligibleCountries must be an ISO country code',
  })
  eligibleCountries?: string[];

  @ApiPropertyOptional({
    description:
      'true = drop remote postings open worldwide (with or without eligibleCountries)',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  excludeWorldwide?: boolean;

  @ApiPropertyOptional({
    description:
      'true = with eligibleCountries, also keep remote postings whose reach is unknown (no effect without eligibleCountries)',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  includeUnknownReach?: boolean;

  @ApiPropertyOptional({
    description: 'Keep listings from these registered sources only (API only)',
    type: [String],
    example: ['fixture'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILTER_SOURCES)
  @IsString({ each: true })
  @Matches(JOB_SOURCE_PATTERN, {
    each: true,
    message: 'each source must be a lowercase provider id',
  })
  sources?: string[];
}
