import { ApiProperty } from '@nestjs/swagger';
import { JobListingDto } from '../../../dto/job-listing.dto';
import { JobMatchScoreDto } from '../../../dto/job-match-score.dto';
import { JobSearchFiltersDto } from '../../../dto/job-search-filters.dto';

/** Wire `SavedJobSearch` (contract 3.1). */
export class SavedJobSearchDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'Remote React roles' })
  name: string;

  @ApiProperty({ type: [String] })
  queries: string[];

  @ApiProperty({ type: JobSearchFiltersDto, nullable: true })
  filters: JobSearchFiltersDto | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;
}

/** Wire `SavedJob` (contract 3.1). */
export class SavedJobDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    description: 'Source of the stored listing (use with jobId to unsave)',
    example: 'fixture',
  })
  source: string;

  @ApiProperty({ description: 'External id of the stored listing' })
  jobId: string;

  @ApiProperty({
    type: JobListingDto,
    description: 'Listing snapshot at save time, with the full description',
  })
  job: JobListingDto;

  @ApiProperty({ format: 'date-time' })
  savedAt: string;

  @ApiProperty({
    type: JobMatchScoreDto,
    nullable: true,
    description: "The user's stored match score for this job, if any",
  })
  match: JobMatchScoreDto | null;
}
