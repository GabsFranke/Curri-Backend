import { ApiProperty } from '@nestjs/swagger';

/** The latest finished search run, for "Updated <relative time>" (contract 3.1 `SearchRunSummary`). */
export class SearchRunSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['completed', 'partial'] })
  status: 'completed' | 'partial';

  @ApiProperty({ format: 'date-time' })
  startedAt: string;

  @ApiProperty({ format: 'date-time' })
  finishedAt: string;

  @ApiProperty()
  postingsFound: number;

  @ApiProperty()
  newPostings: number;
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

  @ApiProperty({ description: 'A completed or partial search run exists' })
  hasPreviousSearch: boolean;

  @ApiProperty({ type: SearchRunSummaryDto, nullable: true })
  lastCompletedRun: SearchRunSummaryDto | null;

  @ApiProperty({ type: [String], example: ['fixture'] })
  providers: string[];
}
