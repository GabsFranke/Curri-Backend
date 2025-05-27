import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsNumber,
  ValidateNested,
  IsArray,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class UpdateVolunteerExperienceItemDto {
  @ApiPropertyOptional({
    description: 'Name of the organization.',
    example: 'City Animal Shelter',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  organization?: string;

  @ApiPropertyOptional({
    description: 'Your role or title in the volunteer position.',
    example: 'Animal Care Volunteer',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  role?: string;

  @ApiPropertyOptional({
    description: 'The cause or area of focus for the volunteer work.',
    example: 'Animal Welfare',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  cause?: string;

  @ApiPropertyOptional({
    description: 'Start date of the volunteer experience (ISO 8601 format).',
    example: '2023-03-01',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description:
      'End date of the volunteer experience (ISO 8601 format). Can be null if ongoing.',
    example: '2023-09-01',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string | null;

  @ApiPropertyOptional({
    description: 'Order in which this item should be displayed.',
    example: 1,
    type: Number,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Description of your responsibilities and achievements.',
    example:
      'Provided daily care for animals, including feeding and exercise. Assisted with adoption events.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Additional metadata for the volunteer experience item.',
    type: 'object',
    example: { customField: 'customValueUpdated' },
    additionalProperties: true,
  })
  @IsOptional()
  metadata?: Record<string, any> | null;

  @ApiPropertyOptional({
    description: 'Highlights of the volunteer experience.',
    type: [HighlightItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[];
}
