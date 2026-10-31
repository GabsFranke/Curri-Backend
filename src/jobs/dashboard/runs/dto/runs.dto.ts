import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  buildMessage,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateBy,
  ValidateNested,
} from 'class-validator';
import { ChargeSummaryDto } from '../../../dto/charge-summary.dto';
import { toBooleanFlag, trimString } from '../../../dto/dto-transforms';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';
import type { ProviderFailureReason } from '../../../types/job-search.types';
import {
  CUSTOM_DESCRIPTION_MAX_CHARS,
  CUSTOM_DESCRIPTION_MIN_CHARS,
  cleanCustomDescription,
} from '../../core/custom-description.util';
import {
  MAX_JOBS_PER_RUN,
  MAX_SELECTION_IDS,
} from '../../core/jobs-dashboard.constants';
import {
  FEED_SORTS,
  FEED_VIEWS,
  MAX_FEED_LIMIT,
} from '../../feed/dto/feed.dto';
import type { FeedSort, FeedView } from '../../feed/dto/feed.dto';

/** Search run statuses (contract 3.1 `SearchRunStatus`). */
export const SEARCH_RUN_STATUSES = [
  'queued',
  'running',
  'completed',
  'partial',
  'failed',
] as const;
export type SearchRunStatus = (typeof SEARCH_RUN_STATUSES)[number];

/**
 * Match run statuses (contract 3.1 `MatchRunStatus`). `cancelled`: a queued
 * run that never ran (`CANCELLED`, `AUTO_SCORE_OFF` or `EXPIRED`).
 */
export const MATCH_RUN_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const;
export type MatchRunStatus = (typeof MATCH_RUN_STATUSES)[number];

/** Terminal match run statuses. */
export const TERMINAL_MATCH_RUN_STATUSES = [
  'completed',
  'failed',
  'cancelled',
] as const;

/**
 * Statuses of an active run of either kind. A user has at most one active
 * search run (the `job_search_runs_one_active_per_user` partial unique
 * index). Match runs queue: any number may wait `queued`, and at most one
 * per user and lane is `running` (`job_match_runs_one_running_per_lane`).
 */
export const ACTIVE_RUN_STATUSES = ['queued', 'running'] as const;
export type ActiveRunStatus = (typeof ACTIVE_RUN_STATUSES)[number];

/**
 * What queued a match run: the Score dialog (`manual`, an `outdated`
 * selection too), a card's Score button (`card`) or a search run (`auto`:
 * its auto-score run, or the automatic free match older runs queued). `refresh` is only read: runs of
 * an earlier automatic refresh of outdated scores; nothing queues one now.
 */
export const MATCH_RUN_ORIGINS = ['manual', 'card', 'auto', 'refresh'] as const;
export type MatchRunOrigin = (typeof MATCH_RUN_ORIGINS)[number];

/**
 * Match run lanes, each a FIFO queue per user with at most one running
 * run: `bulk` (Score dialog and auto-score) and `single`
 * (card clicks), so a card never waits behind a long bulk run.
 */
export const MATCH_RUN_LANES = ['bulk', 'single'] as const;
export type MatchRunLane = (typeof MATCH_RUN_LANES)[number];

/**
 * Search run error codes (contract 3.1 `RunErrorCode`): `INTERRUPTED` (the
 * lease lapsed and the run was recovered) and `INTERNAL` (the worker
 * failed). A spent provider budget refuses the start (429) and never
 * becomes a run.
 */
export const RUN_ERROR_CODES = ['INTERRUPTED', 'INTERNAL'] as const;
export type RunErrorCode = (typeof RUN_ERROR_CODES)[number];

/**
 * Match run error codes: the {@link RUN_ERROR_CODES}, plus
 * - `INSUFFICIENT_BALANCE`: failed at its start, nothing affordable (no
 *   LLM call, cost 0);
 * - `COST_LIMIT`: failed at its start, nothing fits the cost the user
 *   agreed to: the estimate when it was queued (prices rose since, for
 *   example cached requirements expired) or, for an auto-score run, the
 *   auto-score limit lowered since (no LLM call, cost 0);
 * - `CANCELLED`: cancelled while queued (by the user, or emptied by card
 *   clicks that took its postings);
 * - `AUTO_SCORE_OFF`: a paid auto-score run cancelled because auto-score
 *   was turned off;
 * - `EXPIRED`: waited queued longer than 2 hours.
 */
export const MATCH_RUN_ERROR_CODES = [
  ...RUN_ERROR_CODES,
  'INSUFFICIENT_BALANCE',
  'COST_LIMIT',
  'CANCELLED',
  'AUTO_SCORE_OFF',
  'EXPIRED',
] as const;
export type MatchRunErrorCode = (typeof MATCH_RUN_ERROR_CODES)[number];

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
 * `MATCH_IN_PROGRESS` is no longer produced (the free match queues); it is
 * kept to read stored runs.
 */
export const FREE_MATCH_UNAVAILABLE_REASONS = [
  'FREE_MATCH_UNAVAILABLE',
  'MATCH_IN_PROGRESS',
] as const;
export type FreeMatchUnavailableReason =
  (typeof FREE_MATCH_UNAVAILABLE_REASONS)[number];

/**
 * Why a requested posting was not scored (contract 3.1
 * `SkippedPosting.reason`): no longer in the feed (`NOT_FOUND`), no
 * requirements could be extracted or the judge's reply could not be read
 * (`EXTRACTION_FAILED`), not affordable
 * when the run started (`INSUFFICIENT_BALANCE`), over the cost the user
 * agreed to when the run started (`COST_LIMIT`: see the error of that
 * name), hidden after a server-resolved selection chose it (`HIDDEN`), or
 * no longer scorable when the run started (`SHORT_DESCRIPTION`: only the
 * source's short excerpt, for example after the pasted full description
 * was removed while the run waited, or too little description). None of
 * the start-time skips (`NOT_FOUND`, `HIDDEN`, `SHORT_DESCRIPTION`,
 * `INSUFFICIENT_BALANCE`, `COST_LIMIT`) is charged. `EXTRACTION_FAILED`
 * can be: the usage of a fallback extraction that still failed is
 * recorded and charged.
 */
export const SKIPPED_POSTING_REASONS = [
  'NOT_FOUND',
  'EXTRACTION_FAILED',
  'INSUFFICIENT_BALANCE',
  'COST_LIMIT',
  'HIDDEN',
  'SHORT_DESCRIPTION',
] as const;
export type SkippedPostingReason = (typeof SKIPPED_POSTING_REASONS)[number];

/** One provider/query task that failed during a search run (contract 3.1 `ProviderFailure`). */
export class ProviderFailureDto {
  @ApiProperty({ example: 'himalayas' })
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

/**
 * The automatic free match an older search run stored (contract 3.1
 * `FreeMatchOutcome`). Search runs no longer start one: free scores are
 * used by any score instead.
 */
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
      'Postings chosen for the free match: top N of this run by relevance, neither hidden nor applied',
  })
  postingIds: string[];

  @ApiProperty({
    enum: [...FREE_MATCH_UNAVAILABLE_REASONS],
    nullable: true,
  })
  reason: FreeMatchUnavailableReason | null;
}

/** Kinds of a {@link ScoreSelection}. */
export const SCORE_SELECTION_KINDS = [
  'ids',
  'filters',
  'top',
  'outdated',
  'stacks',
] as const;
export type ScoreSelectionKind = (typeof SCORE_SELECTION_KINDS)[number];

/** Common part of every {@link ScoreSelection}; an unknown kind fails here. */
export class ScoreSelectionBaseDto {
  @ApiProperty({ enum: [...SCORE_SELECTION_KINDS] })
  @IsIn(SCORE_SELECTION_KINDS)
  kind: ScoreSelectionKind;
}

/**
 * Score these postings, in this order (duplicates collapsed). Scored
 * postings are allowed (re-score); ids not in the feed are skipped as
 * `NOT_FOUND`.
 */
export class IdsSelectionDto {
  @ApiProperty({ enum: ['ids'] })
  @IsIn(['ids'])
  kind: 'ids';

  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_SELECTION_IDS,
    description: 'job_postings ids; duplicates are collapsed server-side',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SELECTION_IDS)
  @IsUUID('all', { each: true })
  postingIds: string[];
}

/**
 * Every unscored posting of `view` that passes `filters` (`matchTiers` is
 * ignored: unscored postings have no tier), best relevance first (the feed's
 * `relevance` sort), at most 200.
 */
export class FiltersSelectionDto {
  @ApiProperty({ enum: ['filters'] })
  @IsIn(['filters'])
  kind: 'filters';

  @ApiProperty({ type: JobSearchFiltersDto })
  @IsObject()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters: JobSearchFiltersDto;

  @ApiProperty({ enum: [...FEED_VIEWS] })
  @IsIn(FEED_VIEWS)
  view: FeedView;
}

/**
 * The first `n` unscored postings by relevance, like
 * {@link FiltersSelectionDto}. Defaults: no filters, view `all`.
 */
export class TopSelectionDto {
  @ApiProperty({ enum: ['top'] })
  @IsIn(['top'])
  kind: 'top';

  @ApiProperty({ minimum: 1, maximum: MAX_JOBS_PER_RUN })
  @IsInt()
  @Min(1)
  @Max(MAX_JOBS_PER_RUN)
  n: number;

  @ApiPropertyOptional({ type: JobSearchFiltersDto, default: {} })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters?: JobSearchFiltersDto;

  @ApiPropertyOptional({ enum: [...FEED_VIEWS], default: 'all' })
  @IsOptional()
  @IsIn(FEED_VIEWS)
  view?: FeedView;
}

/** Why a scored posting is selected by an `outdated` selection. */
export const OUTDATED_SELECTION_REASONS = ['profile', 'scorer'] as const;
export type OutdatedSelectionReason =
  (typeof OUTDATED_SELECTION_REASONS)[number];

/**
 * Re-score the user's scored postings of the view passing the filters (as
 * the feed shows them, `matchTiers` included; defaults: no filters, view
 * `all`) whose score is outdated for one of `reasons` (both when absent):
 * `profile` (the profile changed since) or `scorer` (an earlier scorer or
 * format). Never a changed description, which the user re-scores from its
 * card. Best relevance first, at most 200 (when free, at most the free scores left). A normal
 * run started by the user: priced, estimated and charged like any other
 * (free while free scores are left), its requirements read from the cache
 * or extracted.
 */
export class OutdatedSelectionDto {
  @ApiProperty({ enum: ['outdated'] })
  @IsIn(['outdated'])
  kind: 'outdated';

  @ApiPropertyOptional({
    type: JobSearchFiltersDto,
    default: {},
    description:
      'The feed filters the selected rows pass, matchTiers included (the rows are scored)',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters?: JobSearchFiltersDto;

  @ApiPropertyOptional({ enum: [...FEED_VIEWS], default: 'all' })
  @IsOptional()
  @IsIn(FEED_VIEWS)
  view?: FeedView;

  @ApiPropertyOptional({
    enum: [...OUTDATED_SELECTION_REASONS],
    isArray: true,
    description: 'Default: both',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(OUTDATED_SELECTION_REASONS, { each: true })
  reasons?: OutdatedSelectionReason[];
}

/**
 * Every unscored posting of the listed company stacks of the feed (the
 * `stack=true` page's `stacks[].key`, including the jobs not loaded yet):
 * the rows of view `all` passing `filters` as the feed applies them
 * (`matchTiers` included), whose stack key is listed (a `posting:<id>` key
 * is that one posting). In the order of `stackKeys`, then `sort` inside
 * each stack; at most 200 (when free, at most the free scores left).
 */
export class StacksSelectionDto {
  @ApiProperty({ enum: ['stacks'] })
  @IsIn(['stacks'])
  kind: 'stacks';

  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: MAX_FEED_LIMIT,
    description:
      'Stack keys of the stacked feed (stacks[].key); duplicates are collapsed server-side',
    example: ['mercado libre', 'posting:0b6f0b8e-3a2c-4d1e-9f00-000000000001'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FEED_LIMIT)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  stackKeys: string[];

  @ApiProperty({
    type: JobSearchFiltersDto,
    description:
      'The feed filters the selected rows pass, matchTiers included (as the stacked feed applies them)',
  })
  @IsObject()
  @ValidateNested()
  @Type(() => JobSearchFiltersDto)
  filters: JobSearchFiltersDto;

  @ApiProperty({ enum: ['all'] })
  @IsIn(['all'])
  view: 'all';

  @ApiProperty({
    enum: [...FEED_SORTS],
    description: 'The feed sort: the order inside each stack',
  })
  @IsIn(FEED_SORTS)
  sort: FeedSort;
}

/** Which postings to score (wire `ScoreSelection`). */
export type ScoreSelection =
  | IdsSelectionDto
  | FiltersSelectionDto
  | TopSelectionDto
  | OutdatedSelectionDto
  | StacksSelectionDto;

/**
 * `@Type` of a selection field: the subtype named by `kind`, and
 * {@link ScoreSelectionBaseDto} (which fails validation) for any other.
 */
function SelectionType() {
  return Type(() => ScoreSelectionBaseDto, {
    keepDiscriminatorProperty: true,
    discriminator: {
      property: 'kind',
      subTypes: [
        { value: IdsSelectionDto, name: 'ids' },
        { value: FiltersSelectionDto, name: 'filters' },
        { value: TopSelectionDto, name: 'top' },
        { value: OutdatedSelectionDto, name: 'outdated' },
        { value: StacksSelectionDto, name: 'stacks' },
      ],
    },
  });
}

/** Outcomes of a search run's auto-score (`AutoScoreOutcome.status`). */
export const AUTO_SCORE_OUTCOME_STATUSES = [
  'requested',
  'queued',
  'skipped',
  'not_started',
] as const;
export type AutoScoreOutcomeStatus =
  (typeof AUTO_SCORE_OUTCOME_STATUSES)[number];

/**
 * Why a search run queued no auto-score run (`AutoScoreOutcome.skipReason`):
 * - `disabled`: auto-score was turned off since the search started;
 * - `no_candidates`: nothing left to queue (no new unscored posting passes
 *   the filters, or every one is already queued or scoring: see
 *   `inOtherRuns`);
 * - `insufficient_balance`: the available balance does not cover the first
 *   job (`requiredCents`);
 * - `limit_too_low`: the limit does not cover the first job;
 * - `queue_full`: too many runs or postings already wait;
 * - `profile_incomplete`: no profile section is filled.
 */
export const AUTO_SCORE_SKIP_REASONS = [
  'disabled',
  'no_candidates',
  'insufficient_balance',
  'limit_too_low',
  'queue_full',
  'profile_incomplete',
] as const;
export type AutoScoreSkipReason = (typeof AUTO_SCORE_SKIP_REASONS)[number];

/**
 * What stopped an auto-score run from taking more postings
 * (`AutoScoreOutcome.stoppedBy`; null when it took every candidate not in
 * other runs):
 * - `cost_limit`: the limit binds;
 * - `balance`: the available balance binds;
 * - `job_cap`: the run holds 200 postings and the next one still fitted;
 * - `queue_cap`: the room left under the 500 postings one user may have
 *   waiting or scoring binds, and the next one still fitted.
 */
export const AUTO_SCORE_STOPPED_BY = [
  'cost_limit',
  'balance',
  'job_cap',
  'queue_cap',
] as const;
export type AutoScoreStoppedBy = (typeof AUTO_SCORE_STOPPED_BY)[number];

/**
 * The selection that scores what an auto-score run left unscored: post it
 * to `match-runs/estimate`, then to `match-runs`.
 */
export class RemainingSelectionDto {
  @ApiProperty({ enum: ['top'] })
  kind: 'top';

  @ApiProperty({ description: 'min(leftUnscored, 200)' })
  n: number;

  @ApiProperty({
    type: JobSearchFiltersDto,
    description: "The search run's filter snapshot, without matchTiers",
  })
  filters: JobSearchFiltersDto;

  @ApiProperty({ enum: ['all'] })
  view: 'all';
}

/** The auto-score match run as read now (not stored on the search run). */
export class AutoScoreRunSummaryDto {
  @ApiProperty({ enum: [...MATCH_RUN_STATUSES] })
  status: MatchRunStatus;

  @ApiProperty()
  scored: number;

  @ApiProperty({ description: 'skipped.length of the match run' })
  skipped: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Charged cents; null until the run is charged',
  })
  costCents: number | null;
}

/** What a search run's auto-score did (wire `AutoScoreOutcome`). */
export class AutoScoreOutcomeDto {
  @ApiProperty({
    enum: [...AUTO_SCORE_OUTCOME_STATUSES],
    description:
      "requested: not decided yet; queued: matchRunId holds the paid auto-score run; skipped: see skipReason; not_started: the search run stopped first or the step failed (the rest can be scored with remainingSelection's filters)",
  })
  status: AutoScoreOutcomeStatus;

  @ApiProperty({ enum: [...AUTO_SCORE_SKIP_REASONS], nullable: true })
  skipReason: AutoScoreSkipReason | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  matchRunId: string | null;

  @ApiProperty({
    description:
      'The limit applied (estimated cents): the lower of the snapshot at search start and the current setting',
  })
  limitCents: number;

  @ApiProperty({
    description:
      'Found by this run, unscored, pass the filters, neither hidden nor applied, scorable',
  })
  candidates: number;

  @ApiProperty({
    description:
      'Of the candidates, already queued or scoring in other runs; not counted twice',
  })
  inOtherRuns: number;

  @ApiProperty({
    description:
      'Not scored: only a short description, or too little description',
  })
  unscorable: number;

  @ApiProperty({ description: 'Put in the auto-score run' })
  queued: number;

  @ApiProperty({ description: 'candidates - inOtherRuns - queued' })
  leftUnscored: number;

  @ApiProperty({ enum: [...AUTO_SCORE_STOPPED_BY], nullable: true })
  stoppedBy: AutoScoreStoppedBy | null;

  @ApiProperty({ description: 'Estimate of the queued run; 0 when none' })
  estimatedCostCents: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Estimate of the first candidate (insufficient_balance and limit_too_low)',
  })
  requiredCents: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Balance at decision time',
  })
  balanceCents: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Balance minus what the paid runs hold (queued, running, ended and not charged yet), at least 0',
  })
  availableCents: number | null;

  @ApiProperty({ type: RemainingSelectionDto, nullable: true })
  remainingSelection: RemainingSelectionDto | null;

  @ApiProperty({ type: AutoScoreRunSummaryDto, nullable: true })
  run: AutoScoreRunSummaryDto | null;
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
    description:
      'The automatic free match an older run started; null for runs since free scores replaced it (search runs no longer start one)',
  })
  freeMatch: FreeMatchOutcomeDto | null;

  @ApiProperty({
    type: AutoScoreOutcomeDto,
    nullable: true,
    description:
      'null when auto-score was off when the search started, or the run predates it',
  })
  autoScore: AutoScoreOutcomeDto | null;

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
      'true when this free run kept free scores (it scored at least one job); false for paid runs and for a free run that scored none',
  })
  freeMatchUsed: boolean;

  @ApiProperty({
    description:
      'Free scores this run kept: one per job a free run scored (the jobs it did not score were given back); 0 for paid runs',
  })
  freeScoresUsed: number;
}

/** A match run (contract 3.1 `MatchRun`). */
export class MatchRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: [...MATCH_RUN_STATUSES] })
  status: MatchRunStatus;

  @ApiProperty({ enum: [...MATCH_RUN_ORIGINS] })
  origin: MatchRunOrigin;

  @ApiProperty({ enum: [...MATCH_RUN_LANES] })
  lane: MatchRunLane;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      '1-based position among the queued runs of its lane; null unless queued',
  })
  queuePosition: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Estimated cost reserved from the balance while queued or running; null when free',
  })
  estimatedCostCents: number | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The search run that queued it (origin 'auto')",
  })
  searchRunId: string | null;

  @ApiProperty({
    description:
      'true = a free run on the free scores (no reservation, never charged)',
  })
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

  @ApiProperty({ enum: [...MATCH_RUN_ERROR_CODES], nullable: true })
  error: MatchRunErrorCode | null;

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

/**
 * `GET /dashboard/jobs/match-runs/active` response (contract 3.1
 * `ActiveMatchRunResponse`): every queued or running match run of the user.
 */
export class ActiveMatchRunResponseDto {
  @ApiProperty({
    type: MatchRunDto,
    nullable: true,
    description:
      'Kept for older clients: the running bulk run, else the running single run, else the first queued run',
  })
  run: MatchRunDto | null;

  @ApiProperty({
    type: [MatchRunDto],
    description:
      'Every queued or running run: the bulk lane first, then the single lane, each running first, then in queue order',
  })
  runs: MatchRunDto[];
}

/** `POST /dashboard/jobs/match-runs/estimate` response fields shared with the legacy `MatchEstimate`. */
export class MatchEstimateDto {
  @ApiProperty({
    description:
      'Postings a start would queue now (selectedJobs): in the feed, not already queued or scoring, within the cap',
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
    description:
      'This request would be free: the user has free scores left. A free request holds at most freeScoresLeft jobs (the rest of the selection waits for a later, paid request)',
  })
  free: boolean;

  @ApiProperty({
    description:
      'Free scores the user has left (of 25); any score takes from them first, one per job',
  })
  freeScoresLeft: number;

  @ApiProperty({ description: 'freeScoresLeft === 0' })
  freeMatchUsed: boolean;

  @ApiProperty({
    description:
      'profileSectionsFilled >= 1 (a score request without it is 422 PROFILE_EMPTY)',
  })
  freeMatchEligible: boolean;

  @ApiProperty()
  profileSectionsFilled: number;

  @ApiProperty({
    description:
      '50 for ids and 200 for filters, top, outdated and stacks; when free, at most freeScoresLeft',
  })
  maxJobs: number;

  @ApiProperty({ description: '0 when free' })
  estimatedCostCents: number;

  @ApiProperty()
  balanceCents: number;

  @ApiProperty({ description: 'free || availableCents >= estimatedCostCents' })
  sufficientBalance: boolean;
}

/** Bulk-lane work a new Score dialog run would wait behind. */
export class QueueAheadDto {
  @ApiProperty({ description: 'Queued and running bulk runs' })
  runs: number;

  @ApiProperty({ description: 'Their postings still waiting or scoring' })
  jobs: number;
}

/** `POST /dashboard/jobs/match-runs/estimate` response (wire `ScoreEstimate`). */
export class ScoreEstimateDto extends MatchEstimateDto {
  @ApiProperty({ enum: [...SCORE_SELECTION_KINDS] })
  selectionKind: ScoreSelectionKind;

  @ApiProperty({
    description:
      'ids: distinct ids in the feed. filters and top: unscored postings passing the filters and view, before the queued ones and the cap are taken out. stacks: likewise, in the listed stacks',
  })
  matchingJobs: number;

  @ApiProperty({ description: 'What a start would queue now (== totalJobs)' })
  selectedJobs: number;

  @ApiProperty({
    description:
      "Already queued or scoring in the user's runs: left out, never charged twice",
  })
  alreadyQueuedJobs: number;

  @ApiProperty({
    description:
      'Cannot be scored, so left out of every selection kind at no cost: only a short excerpt from the source (descriptionComplete false) with no pasted full description, or too little description',
  })
  unscorableJobs: number;

  @ApiProperty({ description: '== maxJobs' })
  cap: number;

  @ApiProperty({
    description:
      'More postings matched than the cap or n: when free, the selection was cut to the free scores left',
  })
  capped: boolean;

  @ApiProperty({
    description:
      "Estimated cost of the user's queued and running paid runs, and of those ended but not charged yet, reserved from the balance",
  })
  reservedCents: number;

  @ApiProperty({ description: 'balanceCents - reservedCents, at least 0' })
  availableCents: number;

  @ApiProperty({
    description:
      'Largest prefix of the selection (in its order) whose estimate fits availableCents',
  })
  affordableJobs: number;

  @ApiProperty({ type: QueueAheadDto })
  queueAhead: QueueAheadDto;
}

/** `POST /dashboard/jobs/search-runs` body (contract 3.2 `StartSearchRunRequest`). */
export class StartSearchRunRequestDto {
  @ApiPropertyOptional({
    description:
      'true bypasses the shared query log, so every query x provider task calls its provider, except for the metered providers (a monthly quota or credits), whose fresh entries are still used',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  refresh?: boolean;

  @ApiPropertyOptional({
    description:
      'No effect: a search run no longer starts a free match by itself (auto-score, when on, uses the free scores first). Still accepted so older clients that send it are not refused.',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  autoFreeMatch?: boolean;
}

/**
 * `POST /dashboard/jobs/match-runs/estimate` body: exactly one of
 * `selection` and the legacy `postingIds` (read as an `ids` selection).
 */
@ApiExtraModels(
  IdsSelectionDto,
  FiltersSelectionDto,
  TopSelectionDto,
  StacksSelectionDto,
)
export class MatchEstimateRequestDto {
  @ApiPropertyOptional({
    oneOf: [
      { $ref: getSchemaPath(IdsSelectionDto) },
      { $ref: getSchemaPath(FiltersSelectionDto) },
      { $ref: getSchemaPath(TopSelectionDto) },
      { $ref: getSchemaPath(StacksSelectionDto) },
    ],
    description: 'Which postings to score, by kind',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @SelectionType()
  selection?: ScoreSelection;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_SELECTION_IDS,
    description:
      'Legacy: the same as selection { kind: ids, postingIds }. Duplicates are collapsed server-side.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SELECTION_IDS)
  @IsUUID('all', { each: true })
  postingIds?: string[];
}

/** Most cents a balance holds (`balance_usd_cents` is `Decimal(10, 4)`). */
const MAX_BALANCE_CENTS = 999_999.9999;

/**
 * A number of cents as estimates and balances hold them: finite, from 0 to
 * {@link MAX_BALANCE_CENTS}, with at most 4 decimal places. The places are
 * counted on the exact decimal value: class-validator's `maxDecimalPlaces`
 * throws on a number JavaScript writes with an exponent (`1e-7`), a 500.
 */
function IsCents(): PropertyDecorator {
  return ValidateBy({
    name: 'isCents',
    validator: {
      validate: (value: unknown): boolean =>
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= MAX_BALANCE_CENTS &&
        new Prisma.Decimal(value).decimalPlaces() <= 4,
      defaultMessage: buildMessage(
        (eachPrefix) =>
          `${eachPrefix}$property must be a number of cents from 0 to ${MAX_BALANCE_CENTS} with at most 4 decimal places`,
      ),
    },
  });
}

/** `POST /dashboard/jobs/match-runs` body (contract 3.2 `StartMatchRunRequest`). */
export class StartMatchRunRequestDto extends MatchEstimateRequestDto {
  @ApiPropertyOptional({
    description:
      'true = only run free, on the free scores left. When none is left the request fails with 409 FREE_MATCH_UNAVAILABLE and never falls back to a paid run.',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  expectFree?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: MAX_BALANCE_CENTS,
    description:
      'The estimate the user saw (estimatedCostCents), at most 4 decimal places. A higher estimate now gives 409 ESTIMATE_CHANGED with details.estimatedCostCents.',
  })
  @IsOptional()
  @IsCents()
  maxCostCents?: number;
}

/** `POST /dashboard/jobs/postings/:postingId/score` response (wire `PostingScoreResponse`). */
export class PostingScoreResponseDto {
  @ApiProperty({ format: 'uuid' })
  postingId: string;

  @ApiProperty({
    enum: ['queued', 'scoring'],
    description:
      'queued: waiting in run (its queuePosition); scoring: run is running and will score it',
  })
  scoring: 'queued' | 'scoring';

  @ApiProperty({ type: MatchRunDto })
  run: MatchRunDto;
}

/**
 * `POST /dashboard/jobs/postings/manual` response: the card's answer
 * ({@link PostingScoreResponseDto}), or no run when the same text was
 * pasted and scored before and that score is current, or `score: false`
 * was sent.
 */
export class ManualPostingScoreResponseDto {
  @ApiProperty({ format: 'uuid' })
  postingId: string;

  @ApiProperty({
    enum: ['queued', 'scoring'],
    nullable: true,
    description:
      'queued: waiting in run (its queuePosition); scoring: run is running and will score it; null: the posting already has a current score, so nothing was queued or charged',
  })
  scoring: 'queued' | 'scoring' | null;

  @ApiProperty({
    type: MatchRunDto,
    nullable: true,
    description: 'null when nothing was queued',
  })
  run: MatchRunDto | null;
}

/** Longest title or company of a pasted posting. */
export const MANUAL_POSTING_FIELD_MAX_CHARS = 300;

/** A pasted string cleaned as a pasted description is; anything else as is. */
const cleanPasted = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? cleanCustomDescription(value) : value;

/** Longest link of a pasted posting. */
export const MANUAL_POSTING_URL_MAX_CHARS = 2048;

/**
 * `POST /dashboard/jobs/postings/manual` body: a job the user pasted on the
 * New CV page, stored as a posting only they can see, then scored.
 */
export class ScoreManualPostingRequestDto {
  @ApiPropertyOptional({
    description:
      'Job title, as posted (trimmed and stripped of control characters)',
    maxLength: MANUAL_POSTING_FIELD_MAX_CHARS,
  })
  @IsOptional()
  @Transform(cleanPasted)
  @IsString()
  @MaxLength(MANUAL_POSTING_FIELD_MAX_CHARS)
  title?: string;

  @ApiPropertyOptional({
    description:
      'Company name, as posted (trimmed and stripped of control characters)',
    maxLength: MANUAL_POSTING_FIELD_MAX_CHARS,
  })
  @IsOptional()
  @Transform(cleanPasted)
  @IsString()
  @MaxLength(MANUAL_POSTING_FIELD_MAX_CHARS)
  company?: string;

  @ApiProperty({
    description: `The full job description. Trimmed and stripped of control characters, then ${CUSTOM_DESCRIPTION_MIN_CHARS} to ${CUSTOM_DESCRIPTION_MAX_CHARS} characters.`,
    minLength: CUSTOM_DESCRIPTION_MIN_CHARS,
    maxLength: CUSTOM_DESCRIPTION_MAX_CHARS,
  })
  @Transform(cleanPasted)
  @IsString()
  @Length(CUSTOM_DESCRIPTION_MIN_CHARS, CUSTOM_DESCRIPTION_MAX_CHARS)
  description: string;

  @ApiPropertyOptional({
    description:
      'Link to the original posting; stored only when it is http(s), else dropped',
    maxLength: MANUAL_POSTING_URL_MAX_CHARS,
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(MANUAL_POSTING_URL_MAX_CHARS)
  url?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'false stores the posting and saves it for the user but queues no match run and charges nothing: the answer has run null',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  score?: boolean;
}
