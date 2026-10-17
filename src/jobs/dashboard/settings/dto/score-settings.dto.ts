import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { toBooleanFlag } from '../../../dto/dto-transforms';
import {
  AUTO_SCORE_MAX_LIMIT_CENTS,
  AUTO_SCORE_MIN_LIMIT_CENTS,
  MAX_JOBS_PER_RUN,
} from '../../core/jobs-dashboard.constants';

/** `GET /dashboard/jobs/score-settings` response (wire `ScoreSettings`). */
export class ScoreSettingsDto {
  @ApiProperty({
    description:
      'After each search, score the new jobs that pass the filters, best matches first, up to limitCents',
  })
  autoScore: boolean;

  @ApiProperty({
    description: 'Per-search auto-score limit, in estimated cents',
    minimum: AUTO_SCORE_MIN_LIMIT_CENTS,
    maximum: AUTO_SCORE_MAX_LIMIT_CENTS,
    example: 100,
  })
  limitCents: number;

  @ApiProperty({ example: AUTO_SCORE_MIN_LIMIT_CENTS })
  minLimitCents: number;

  @ApiProperty({ example: AUTO_SCORE_MAX_LIMIT_CENTS })
  maxLimitCents: number;

  @ApiProperty({
    description: 'Most jobs one auto-score run takes',
    example: MAX_JOBS_PER_RUN,
  })
  maxJobsPerSearch: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Last time the user saved these settings; null = the defaults were never changed (show the one-time notice)',
  })
  updatedAt: string | null;
}

/**
 * `PUT /dashboard/jobs/score-settings` body: at least one field. An absent
 * field keeps its value.
 */
export class PutScoreSettingsRequestDto {
  @ApiPropertyOptional({
    description:
      'false also cancels the queued paid auto-score runs (a running one finishes)',
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  autoScore?: boolean;

  @ApiPropertyOptional({
    minimum: AUTO_SCORE_MIN_LIMIT_CENTS,
    maximum: AUTO_SCORE_MAX_LIMIT_CENTS,
    description: 'Whole cents',
  })
  @IsOptional()
  @IsInt()
  @Min(AUTO_SCORE_MIN_LIMIT_CENTS)
  @Max(AUTO_SCORE_MAX_LIMIT_CENTS)
  limitCents?: number;
}

/** `PUT /dashboard/jobs/score-settings` response. */
export class PutScoreSettingsResponseDto extends ScoreSettingsDto {
  @ApiProperty({
    type: [String],
    description:
      'Queued paid auto-score runs cancelled (AUTO_SCORE_OFF) because autoScore is false',
  })
  cancelledRunIds: string[];
}
