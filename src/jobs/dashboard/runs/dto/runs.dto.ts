import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
} from 'class-validator';
import { ChargeSummaryDto } from '../../../dto/charge-summary.dto';
import { toBooleanFlag } from '../../../dto/dto-transforms';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';
import { MAX_JOBS_PER_MATCH } from '../../../shared/matching/matching.types';
import type { ProviderFailureReason } from '../../../types/job-search.types';

/** Search run statuses (contract 3.1 `SearchRunStatus`). */
export const SEARCH_RUN_STATUSES = [
  'queued',
  'running',
  'completed',
  'partial',
  'failed',
] as const;
export type SearchRunStatus = (typeof SEARCH_RUN_STATUSES)[number];

/** Match run statuses (contract 3.1 `MatchRunStatus`). */
export const MATCH_RUN_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
] as const;
export type MatchRunStatus = (typeof MATCH_RUN_STATUSES)[number];

/**
 * Statuses of an active run of either kind. At most one run per user and kind
 * may hold one of them (the `*_one_active_per_user` partial unique indexes).
 */
export const ACTIVE_RUN_STATUSES = ['queued', 'running'] as const;
export type ActiveRunStatus = (typeof ACTIVE_RUN_STATUSES)[number];

/**
 * Run error codes (contract 3.1 `RunErrorCode`): `INTERRUPTED` (the lease
 * lapsed and the run was recovered) and `INTERNAL` (the worker failed). A
 * spent provider budget refuses the start (429) and never becomes a run.
 */
export const RUN_ERROR_CODES = ['INTERRUPTED', 'INTERNAL'] as const;
export type RunErrorCode = (typeof RUN_ERROR_CODES)[number];

/**
 * The {@link ProviderFailureReason}s a run reports, for reading stored
 * failures. A stored `not_configured` failure (a provider missing its
 * configuration, or none registered) is a server fault the user cannot act
 * on: it is logged and left out of the run's `failures`.
 */
export const PROVIDER_FAILURE_REASONS: readonly ProviderFailureReason[] = [
  'timeout',
  'rate_limited',
  'unavailable',
];

/** Outcomes of a search run's automatic free match (contract 3.1 `FreeMatchOutcome.status`). */
export const FREE_MATCH_OUTCOME_STATUSES = [
  'requested',
  'started',
  'unavailable',
  'no_results',
] as const;
export type FreeMatchOutcomeStatus =
  (typeof FREE_MATCH_OUTCOME_STATUSES)[number];

/**
 * Why an automatic free match did not start (contract 3.1
 * `FreeMatchOutcome.reason`). It asks for at most the free match limit with
 * `expectFree`, so a refusal over the limit is `FREE_MATCH_UNAVAILABLE`.
 */
export const FREE_MATCH_UNAVAILABLE_REASONS = [
  'FREE_MATCH_UNAVAILABLE',
  'MATCH_IN_PROGRESS',
] as const;
export type FreeMatchUnavailableReason =
  (typeof FREE_MATCH_UNAVAILABLE_REASONS)[number];

/** Why a requested posting was not scored (contract 3.1 `SkippedPosting.reason`). */
export const SKIPPED_POSTING_REASONS = [
  'NOT_FOUND',
  'EXTRACTION_FAILED',
] as const;
export type SkippedPostingReason = (typeof SKIPPED_POSTING_REASONS)[number];

/** One provider/query task that failed during a search run (contract 3.1 `ProviderFailure`). */
export class ProviderFailureDto {
  @ApiProperty({ example: 'jsearch' })
  provider: string;

  @ApiProperty({ example: 'frontend engineer react' })
  query: string;

  @ApiProperty({
    enum: [...PROVIDER_FAILURE_REASONS],
    example: 'rate_limited',
    description: 'Failure code; the upstream detail is only logged',
  })
  reason: ProviderFailureReason;
}

/** The automatic free match of a first-time search run (contract 3.1 `FreeMatchOutcome`). */
export class FreeMatchOutcomeDto {
  @ApiProperty({ enum: [...FREE_MATCH_OUTCOME_STATUSES] })
  status: FreeMatchOutcomeStatus;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "Set when status = 'started'",
  })
  matchRunId: string | null;

  @ApiProperty({
    type: [String],
    description:
      'Postings chosen for the free match: top N of this run by relevance, not hidden',
  })
  postingIds: string[];

  @ApiProperty({
    enum: [...FREE_MATCH_UNAVAILABLE_REASONS],
    nullable: true,
  })
  reason: FreeMatchUnavailableReason | null;
}

/** A search run (contract 3.1 `SearchRun`). */
export class SearchRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    enum: [...SEARCH_RUN_STATUSES],
    description:
      'failed: something failed and no provider task or query-log hit succeeded; partial: some tasks failed (not counting not_configured) and at least one succeeded, possibly with 0 postings; completed: otherwise, including only not_configured failures beside a success, and a search with no task to run and no failure',
  })
  status: SearchRunStatus;

  @ApiProperty({ type: [String], description: 'Snapshot of the draft queries' })
  queries: string[];

  @ApiProperty({
    type: JobSearchFiltersDto,
    description: 'Snapshot of the draft filters; {} when none were set',
  })
  filters: JobSearchFiltersDto;

  @ApiProperty({
    type: [String],
    description:
      'Snapshot of the draft Locations (uppercase ISO country codes); every query ran once per Location. [] for runs started before Locations existed.',
    example: ['AR'],
  })
  locations: string[];

  @ApiProperty({ description: 'true = the query log was bypassed' })
  refresh: boolean;

  @ApiProperty({ description: 'Provider requests made (query-log misses)' })
  providerCalls: number;

  @ApiProperty({
    description: 'Distinct postings returned by this run, after dedup',
  })
  postingsFound: number;

  @ApiProperty({
    description: "Postings that entered the user's feed with this run",
  })
  newPostings: number;

  @ApiProperty({
    type: [ProviderFailureDto],
    description:
      'Failed provider tasks; never not_configured (a server configuration fault, only logged)',
  })
  failures: ProviderFailureDto[];

  @ApiProperty({ enum: [...RUN_ERROR_CODES], nullable: true })
  error: RunErrorCode | null;

  @ApiProperty({
    type: FreeMatchOutcomeDto,
    nullable: true,
    description: 'null unless autoFreeMatch was requested',
  })
  freeMatch: FreeMatchOutcomeDto | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt: string | null;
}

/** A requested posting that was not scored (contract 3.1 `SkippedPosting`). */
export class SkippedPostingDto {
  @ApiProperty({ format: 'uuid' })
  postingId: string;

  @ApiProperty({ enum: [...SKIPPED_POSTING_REASONS] })
  reason: SkippedPostingReason;
}

/** What a match run cost (contract 3.1 `MatchCharge`). */
export class MatchChargeDto extends ChargeSummaryDto {
  @ApiProperty({ description: 'Postings scored by the run' })
  jobsMatched: number;

  @ApiProperty({
    description: 'Scored postings whose requirements came from the cache',
  })
  cachedJobs: number;

  @ApiProperty({
    description:
      'true when this run used the one-time free match (a free run that scored a job or used tokens keeps it); false for paid runs and for a free run that used nothing, whose free match was given back',
  })
  freeMatchUsed: boolean;
}

/** A match run (contract 3.1 `MatchRun`). */
export class MatchRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: [...MATCH_RUN_STATUSES] })
  status: MatchRunStatus;

  @ApiProperty({ description: 'true = the one-time free match' })
  free: boolean;

  @ApiProperty({ type: [String] })
  postingIds: string[];

  @ApiProperty({ description: 'Postings to score (postingIds.length)' })
  total: number;

  @ApiProperty({ description: 'Monotonic' })
  scored: number;

  @ApiProperty({ type: [SkippedPostingDto], description: 'Monotonic' })
  skipped: SkippedPostingDto[];

  @ApiProperty({
    type: MatchChargeDto,
    nullable: true,
    description: 'null until the run is terminal; free runs have costCents 0',
  })
  charge: MatchChargeDto | null;

  @ApiProperty({ enum: [...RUN_ERROR_CODES], nullable: true })
  error: RunErrorCode | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt: string | null;
}

/** `GET /dashboard/jobs/search-runs/latest` response (contract 3.1 `LatestSearchRunResponse`). */
export class LatestSearchRunResponseDto {
  @ApiProperty({ type: SearchRunDto, nullable: true })
  run: SearchRunDto | null;
}

/** `GET /dashboard/jobs/match-runs/active` response (contract 3.1 `ActiveMatchRunResponse`). */
export class ActiveMatchRunResponseDto {
  @ApiProperty({ type: MatchRunDto, nullable: true })
  run: MatchRunDto | null;
}

/** `POST /dashboard/jobs/match-runs/estimate` response (contract 3.1 `MatchEstimate`). */
export class MatchEstimateDto {
  @ApiProperty({
    description: "Distinct postingIds received that are in the user's feed",
  })
  totalJobs: number;

  @ApiProperty({
    description:
      'Requirements already in the requirements cache (fresh, not a keyword fallback)',
  })
  cachedJobs: number;

  @ApiProperty()
  uncachedJobs: number;

  @ApiProperty({
    description: 'Have a stored score; scoring again overwrites it',
  })
  alreadyScoredJobs: number;

  @ApiProperty({
    description: 'This request would use the one-time free match',
  })
  free: boolean;

  @ApiProperty()
  freeMatchUsed: boolean;

  @ApiProperty({ description: 'profileSectionsFilled >= 3' })
  freeMatchEligible: boolean;

  @ApiProperty()
  profileSectionsFilled: number;

  @ApiProperty({ description: '25 when free, else 50' })
  maxJobs: number;

  @ApiProperty({ description: '0 when free' })
  estimatedCostCents: number;

  @ApiProperty()
  balanceCents: number;

  @ApiProperty({ description: 'true when free' })
  sufficientBalance: boolean;
}

/** `POST /dashboard/jobs/search-runs` body (contract 3.2 `StartSearchRunRequest`). */
export class StartSearchRunRequestDto {
  @ApiPropertyOptional({
    description:
      'true bypasses the shared query log, so every query x provider task calls its provider',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  refresh?: boolean;

  @ApiPropertyOptional({
    description:
      'true = when the run finishes, start the one-time free match on its top postings (never a paid match)',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  autoFreeMatch?: boolean;
}

/** `POST /dashboard/jobs/match-runs/estimate` body (contract 3.2 `MatchEstimateRequest`). */
export class MatchEstimateRequestDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_JOBS_PER_MATCH,
    description: 'job_postings ids; duplicates are collapsed server-side',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_JOBS_PER_MATCH)
  @IsUUID('all', { each: true })
  postingIds: string[];
}

/** `POST /dashboard/jobs/match-runs` body (contract 3.2 `StartMatchRunRequest`). */
export class StartMatchRunRequestDto extends MatchEstimateRequestDto {
  @ApiPropertyOptional({
    description:
      'true = only run as the one-time free match. When it cannot be granted the request fails with 409 FREE_MATCH_UNAVAILABLE and never falls back to a paid match.',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  expectFree?: boolean;
}
