import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { REMOTE_SCOPES, SALARY_PERIODS } from '../types/job.types';
import type { RemoteScope, SalaryPeriod } from '../types/job.types';
import { SENIORITIES, Seniority } from '../types/job-search.types';

/** The source a posting must be credited to (contract L4). */
export class JobAttributionDto {
  @ApiProperty({ example: 'Himalayas' })
  name: string;

  @ApiProperty({
    description: "The posting's page on the source, to link back to",
    example: 'https://himalayas.app/companies/acme/jobs/backend-engineer',
  })
  url: string;
}

/**
 * Wire `JobListing` (contract 3.1). Built from the domain listing by
 * `toJobListingDto`; list endpoints carry a description snippet, the detail
 * endpoint the full text.
 */
export class JobListingDto {
  @ApiProperty({
    description:
      "Provider's external job id (URL-encode it when used in a path)",
    example: 'fx-01',
  })
  id: string;

  @ApiProperty({ description: 'Lowercase provider id', example: 'fixture' })
  source: string;

  @ApiProperty({ example: 'Senior Frontend Engineer' })
  title: string;

  @ApiProperty({ example: 'Quillberry Health' })
  company: string;

  @ApiProperty({
    description:
      'Plain text. List endpoints: snippet of at most 500 chars. Detail endpoint: full text of at most 12000 chars.',
  })
  description: string;

  @ApiProperty({ description: "Posting or apply URL, '' when unknown" })
  url: string;

  @ApiProperty({ example: 'Remote (US)' })
  location: string;

  @ApiPropertyOptional()
  isRemote?: boolean;

  @ApiPropertyOptional({
    description: 'Provider value, e.g. FULLTIME, PARTTIME, CONTRACTOR, INTERN',
  })
  employmentType?: string;

  @ApiPropertyOptional({ description: 'Annualized minimum salary' })
  salaryMin?: number;

  @ApiPropertyOptional({ description: 'Annualized maximum salary' })
  salaryMax?: number;

  @ApiPropertyOptional({ description: 'ISO 4217 code', example: 'USD' })
  salaryCurrency?: string;

  @ApiPropertyOptional({
    enum: [...SALARY_PERIODS],
    nullable: true,
    description:
      'The period the salary was posted per (salaryMin and salaryMax stay annualized: divide by 2080 for hour, 260 day, 52 week, 12 month); null or absent means per year',
    example: 'hour',
  })
  salaryPeriod?: SalaryPeriod | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'salaryMin in annual USD, converted with daily exchange rates (Rates By Exchange Rate API, https://www.exchangerate-api.com); null when it cannot be converted. Dashboard responses only (feed and posting detail); never on the public endpoints.',
    example: 15800,
  })
  salaryMinUsd?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'salaryMax in annual USD, as salaryMinUsd',
    example: 21100,
  })
  salaryMaxUsd?: number | null;

  @ApiProperty({ description: 'ISO 8601', format: 'date-time' })
  postedDate: string;

  @ApiPropertyOptional({
    description: 'Every source this listing was merged from',
    type: [String],
  })
  sourceTags?: string[];

  @ApiPropertyOptional({
    enum: [...SENIORITIES],
    nullable: true,
    description:
      'Derived from the title. Set wherever a stored posting is mapped (feed, posting detail, public detail from the database); null when not classified yet. Public search results may omit it.',
  })
  seniority?: Seniority | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 30,
    description:
      'Smallest years-of-experience figure the posting states (title and description); null when it states none. Set like seniority.',
  })
  minYearsExperience?: number | null;

  @ApiPropertyOptional({
    description:
      "ISO 3166-1 alpha-2 code of an on-site posting's country; absent when unknown",
    example: 'AR',
  })
  country?: string;

  @ApiProperty({
    type: [String],
    description:
      'ISO 3166-1 alpha-2 codes of the countries a remote posting is restricted to; [] when none are listed',
    example: ['AR', 'BR'],
  })
  locationRestrictions: string[];

  @ApiProperty({
    type: [Number],
    description: 'UTC offsets in hours a remote posting is restricted to',
    example: [-3, -2],
  })
  timezoneRestrictions: number[];

  @ApiProperty({
    enum: [...REMOTE_SCOPES],
    nullable: true,
    description:
      'Who may apply to a remote posting: worldwide (no restriction listed), restricted (locationRestrictions), unknown (no data); null for an on-site posting',
  })
  remoteScope: RemoteScope | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the provider expires the posting; past = may be closed',
  })
  expiresAt: string | null;

  @ApiProperty({
    type: JobAttributionDto,
    nullable: true,
    description:
      'Set when the source must be credited: show "View on {name}" linking to url and "Job data from {name}"',
  })
  attribution: JobAttributionDto | null;

  @ApiProperty({
    description:
      "true: the source's terms allow syndication or say nothing about it; its public page is indexed with JobPosting structured data when the description is complete and the job is open. false: noindex and no JobPosting",
  })
  syndicationAllowed: boolean;

  @ApiProperty({
    description:
      'false: the description is only a short excerpt from the source; open the posting for full details. Such a job is not scored until the user pastes its full description (FeedItem.scorable).',
  })
  descriptionComplete: boolean;
}

/** `GET /jobs/:source/:jobId` response. */
export class JobDetailResponseDto {
  @ApiProperty({ type: JobListingDto })
  job: JobListingDto;
}

/** `GET /jobs/search` response (contract 3.1 `PublicJobSearchResponse`). */
export class PublicJobSearchResponseDto {
  @ApiProperty({
    type: [JobListingDto],
    description: 'Listings with description snippets',
  })
  jobs: JobListingDto[];

  @ApiProperty({ description: 'Matches after filters, before pagination' })
  total: number;

  @ApiProperty({ description: '1-based page number' })
  page: number;

  @ApiProperty()
  limit: number;

  @ApiProperty()
  hasMore: boolean;

  @ApiProperty({
    description:
      'true when at least one provider call failed (not counting a provider missing its configuration, which is only logged): results may be incomplete',
  })
  degraded: boolean;

  @ApiProperty({
    description:
      'true when every provider call failed (a provider missing its configuration counts as failed), so no job could be fetched: an outage, not "nothing matched"',
  })
  unavailable: boolean;

  @ApiPropertyOptional({
    description:
      'Set when q is empty or nothing matched (not when unavailable), e.g. "Enter a keyword to search jobs."',
  })
  message?: string;

  @ApiProperty({
    description: 'Registered provider sources, for the source filter',
    type: [String],
    example: ['fixture'],
  })
  providers: string[];
}
