import { ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { JobListingDto } from '../../dto/job-listing.dto';
import { JobMatchScoreDto } from '../../dto/job-match-score.dto';
import { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import type { ProviderFailureReason } from '../../types/job-search.types';

/** One provider/query pair that failed during the search fan-out. */
export class ProviderFailureDto {
  @ApiProperty({ example: 'jsearch' })
  provider: string;

  @ApiProperty({ example: 'frontend engineer react' })
  query: string;

  @ApiProperty({
    enum: ['timeout', 'rate_limited', 'unavailable', 'not_configured'],
    example: 'rate_limited',
    description: 'Failure code; the upstream detail is only logged',
  })
  reason: ProviderFailureReason;
}

/** The most recent page-1 dashboard search. */
export class LastSearchDto {
  @ApiProperty({ type: [String] })
  queries: string[];

  @ApiProperty({
    type: JobSearchFiltersDto,
    description: 'Always an object; {} when no filters were set',
  })
  filters: JobSearchFiltersDto;

  @ApiProperty({ format: 'date-time' })
  searchedAt: string;
}

/** `GET /dashboard/jobs/search-status` response (contract 3.1 `SearchStatus`). */
export class SearchStatusDto {
  @ApiProperty({
    description:
      '!freeMatchUsed && profileSectionsFilled >= profileSectionsRequired',
  })
  freeMatchAvailable: boolean;

  @ApiProperty()
  freeMatchUsed: boolean;

  @ApiProperty({ description: 'Distinct ACTIVE profile sections (0-10)' })
  profileSectionsFilled: number;

  @ApiProperty({ example: 3 })
  profileSectionsRequired: number;

  @ApiProperty({ example: 25 })
  freeMatchJobLimit: number;

  @ApiProperty({ example: 50 })
  paidMatchJobLimit: number;

  @ApiProperty()
  savedSearchesCount: number;

  @ApiProperty()
  savedJobsCount: number;

  @ApiProperty({ description: 'lastSearch !== null' })
  hasPreviousSearch: boolean;

  @ApiProperty({ type: LastSearchDto, nullable: true })
  lastSearch: LastSearchDto | null;

  @ApiProperty({ type: [String], example: ['fixture'] })
  providers: string[];
}

/** `POST /dashboard/jobs/queries/build` response (contract 3.1 `BuiltQueries`). */
export class BuiltQueriesDto {
  @ApiProperty({
    type: [String],
    description:
      'profileQueries then aiQueries, deduped case-insensitively, at most 7',
  })
  queries: string[];

  @ApiProperty({ type: [String], description: 'Deterministic, from profile' })
  profileQueries: string[];

  @ApiProperty({
    type: [String],
    description:
      '0-3 fast-model suggestions, generated once before the free match is used',
  })
  aiQueries: string[];
}

/** What a request cost (contract 3.1 `ChargeSummary`). */
export class ChargeSummaryDto {
  @ApiProperty({ description: 'true when the request was not billed' })
  free: boolean;

  @ApiProperty({ description: 'USD cents charged, 0 when free' })
  costCents: number;

  @ApiProperty()
  promptTokens: number;

  @ApiProperty()
  completionTokens: number;
}

/** `POST /dashboard/jobs/queries/suggest` response. */
export class SuggestQueriesResponseDto {
  @ApiProperty({
    type: [String],
    description: '0-3 suggestions, none duplicating existingQueries',
  })
  suggestions: string[];

  @ApiProperty({ type: ChargeSummaryDto })
  charge: ChargeSummaryDto;
}

/** `POST /dashboard/jobs/search` response (contract 3.1 `JobSearchResponse`). */
export class DashboardJobSearchResponseDto {
  @ApiProperty({
    type: [JobListingDto],
    description: 'Listings with description snippets',
  })
  jobs: JobListingDto[];

  @ApiProperty({
    description: 'After hidden-job exclusion and filters, before pagination',
  })
  total: number;

  @ApiProperty({ description: '1-based' })
  page: number;

  @ApiProperty()
  limit: number;

  @ApiProperty()
  hasMore: boolean;

  @ApiProperty({ description: 'true when at least one provider call failed' })
  degraded: boolean;

  @ApiProperty({ type: [ProviderFailureDto] })
  failures: ProviderFailureDto[];

  @ApiProperty({
    description:
      'Stored match results of jobs on this page, keyed `${source}:${jobId}`',
    type: 'object',
    additionalProperties: { $ref: getSchemaPath(JobMatchScoreDto) },
  })
  matches: Record<string, JobMatchScoreDto>;

  @ApiProperty({ format: 'date-time' })
  searchedAt: string;
}

/** `POST /dashboard/jobs/match/estimate` response (contract 3.1 `MatchEstimate`). */
export class MatchEstimateDto {
  @ApiProperty({ description: 'Distinct refs received' })
  totalJobs: number;

  @ApiProperty({ description: 'Requirements already extracted' })
  cachedJobs: number;

  @ApiProperty({
    description:
      'Need LLM extraction; refs missing from the listing cache count here',
  })
  uncachedJobs: number;

  @ApiProperty({
    description: 'Have a stored result; scoring again overwrites it',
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

/** What a match request cost (contract 3.1 `MatchCharge`). */
export class MatchChargeDto extends ChargeSummaryDto {
  @ApiProperty({ description: 'Jobs scored by this request' })
  jobsMatched: number;

  @ApiProperty({
    description: 'Scored jobs whose requirements came from the cache',
  })
  cachedJobs: number;
}

/** A requested job that was not scored. */
export class SkippedJobDto {
  @ApiProperty()
  source: string;

  @ApiProperty()
  jobId: string;

  @ApiProperty({ enum: ['NOT_FOUND', 'EXTRACTION_FAILED'] })
  reason: 'NOT_FOUND' | 'EXTRACTION_FAILED';
}

/** `POST /dashboard/jobs/match` response (contract 3.1 `MatchResponse`). */
export class MatchResponseDto {
  @ApiProperty({
    type: [JobMatchScoreDto],
    description: 'Sorted by overall, highest first',
  })
  matches: JobMatchScoreDto[];

  @ApiProperty({ type: [SkippedJobDto] })
  skipped: SkippedJobDto[];

  @ApiProperty({ type: MatchChargeDto })
  charge: MatchChargeDto;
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

/** `POST /dashboard/jobs/:source/:jobId/tailor` response. */
export class TailorCvResponseDto {
  @ApiProperty({ format: 'uuid' })
  cvId: string;

  @ApiProperty()
  cvName: string;

  @ApiProperty({
    description:
      'true = new CV created from the template, false = existing CV updated',
  })
  created: boolean;

  @ApiProperty({ type: TailoredJobDto })
  job: TailoredJobDto;
}
