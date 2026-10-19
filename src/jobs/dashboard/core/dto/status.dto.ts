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
      'Free scores the user has left: any score (a card, the Score dialog, auto-score) takes from them first, one per job',
    example: 25,
  })
  freeScoresLeft: number;

  @ApiProperty({
    description: 'Free scores every user starts with',
    example: 25,
  })
  freeScoresTotal: number;

  @ApiProperty({
    description:
      'freeScoresLeft > 0 && profileSectionsFilled >= profileSectionsRequired',
  })
  freeMatchAvailable: boolean;

  @ApiProperty({ description: 'freeScoresLeft === 0' })
  freeMatchUsed: boolean;

  @ApiProperty({ description: 'Distinct ACTIVE profile sections (0-10)' })
  profileSectionsFilled: number;

  @ApiProperty({
    description:
      'Filled profile sections a score needs (below it a score request is 422 PROFILE_EMPTY)',
    example: 1,
  })
  profileSectionsRequired: number;

  @ApiProperty({ description: '== freeScoresTotal', example: 25 })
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
