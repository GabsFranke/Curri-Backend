import { ApiProperty } from '@nestjs/swagger';
import {
  MATCH_REQUIREMENT_KINDS,
  type MatchRequirementKind,
} from '../../../dto/job-match-score.dto';

/** A saved job that lists a requirement the user does not meet. */
export class SavedGapJobDto {
  @ApiProperty({ format: 'uuid', description: 'job_postings id' })
  postingId: string;

  @ApiProperty({ description: 'The posting title, as posted' })
  title: string;

  @ApiProperty({ description: 'The posting company, as posted' })
  company: string;
}

/**
 * One requirement the user does not meet, over every saved job whose
 * score lists it (`GET dashboard/jobs/saved/gaps`).
 */
export class SavedGapDto {
  @ApiProperty({
    description:
      'The requirement as the first saved job (newest saved first) states it, whitespace collapsed. Requirements are grouped by this text lowercased, trimmed and whitespace collapsed, with no fuzzy matching.',
  })
  text: string;

  @ApiProperty({
    enum: MATCH_REQUIREMENT_KINDS,
    description: 'must when any saved job lists it as a must-have',
  })
  kind: MatchRequirementKind;

  @ApiProperty({ description: 'How many saved jobs list it unmet' })
  count: number;

  @ApiProperty({
    type: [SavedGapJobDto],
    description: 'Those jobs, newest saved first',
  })
  jobs: SavedGapJobDto[];
}
