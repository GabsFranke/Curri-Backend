import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SENIORITIES, Seniority } from '../types/job-search.types';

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
    description: 'true when at least one provider call failed',
  })
  degraded: boolean;

  @ApiPropertyOptional({
    description:
      'Set when q is empty or nothing matched, e.g. "Enter a keyword to search jobs."',
  })
  message?: string;

  @ApiProperty({
    description: 'Registered provider sources, for the source filter',
    type: [String],
    example: ['fixture'],
  })
  providers: string[];
}
