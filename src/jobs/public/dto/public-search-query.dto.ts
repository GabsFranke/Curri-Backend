import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { toBooleanFlag, trimString } from '../../dto/dto-transforms';
import { JOB_SOURCE_PATTERN } from '../../dto/job-ref.dto';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../types/job-search.types';

/** Highest page the public board serves. */
export const PUBLIC_MAX_PAGE = 50;

/** Query string of `GET /jobs/search`. */
export class PublicSearchQueryDto {
  @ApiPropertyOptional({
    description: 'Keywords. Empty or blank returns no jobs and a hint message.',
    maxLength: 200,
    example: 'react',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: PUBLIC_MAX_PAGE, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_MAX_PAGE)
  page?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;

  @ApiPropertyOptional({
    description: 'true = remote only, false = on-site only',
    enum: ['true', 'false'],
  })
  @IsOptional()
  @Transform(toBooleanFlag)
  @IsBoolean()
  remote?: boolean;

  @ApiPropertyOptional({
    description: 'A registered provider source id',
    example: 'fixture',
  })
  @IsOptional()
  @IsString()
  @Matches(JOB_SOURCE_PATTERN, {
    message: 'source must be a lowercase provider id',
  })
  source?: string;
}
