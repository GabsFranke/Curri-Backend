import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsNumber, // Added IsNumber
  ValidateNested,
  IsArray,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class CreateVolunteerExperienceItemDto {
  @ApiProperty({
    description: 'Name of the organization.',
    example: 'Community Food Bank',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  organization: string;

  @ApiProperty({
    description: 'Your role or title in the volunteer position.',
    example: 'Event Coordinator Assistant',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  role: string;

  @ApiPropertyOptional({
    description: 'The cause or area of focus for the volunteer work.',
    example: 'Hunger Relief',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  cause?: string;

  @ApiPropertyOptional({
    description: 'Start date of the volunteer experience (ISO 8601 format).',
    example: '2022-07-01',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description:
      'End date of the volunteer experience (ISO 8601 format). Can be null if ongoing.',
    example: '2023-01-01',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string | null;

  @ApiPropertyOptional({
    description: 'Description of your responsibilities and achievements.',
    example:
      'Assisted in organizing fundraising events and coordinating volunteer schedules. Helped increase event attendance by 15%.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Order in which this item should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the volunteer experience item.',
    type: 'object',
    example: { customField: 'customValue' },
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
