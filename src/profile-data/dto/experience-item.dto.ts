import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer'; // For @Type decorator
import { HighlightItemDto } from './highlight-item.dto';

export class ExperienceItemDto {
  @ApiProperty({
    description: 'The unique identifier for the experience item.',
    example: 'a1b2c3d4-e5f6-7890-1234-567890abcdef',
  })
  @IsUUID()
  id: string;

  @ApiProperty({
    description: 'The job title or role.',
    example: 'Software Engineer',
  })
  @IsString()
  @IsNotEmpty()
  job_title: string; // Renamed from title

  @ApiProperty({
    description: 'The company name.',
    example: 'Tech Solutions Inc.',
  })
  @IsString()
  @IsNotEmpty()
  company_name: string; // Renamed from company

  @ApiPropertyOptional({
    description: 'The location of the company.',
    example: 'San Francisco, CA',
  })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional({
    description: 'Display order for the experience item.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number; // Added

  @ApiPropertyOptional({
    description: 'The start date of the experience.',
    example: '2020-01-15T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  startDate?: Date;

  @ApiPropertyOptional({
    description: 'The end date of the experience. Null if current.',
    example: '2022-01-15T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  endDate?: Date; // Verified

  @ApiPropertyOptional({
    description: 'A description of the role and responsibilities.',
    example: 'Developed and maintained web applications.',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'AI-generated metadata for the experience item.',
    example: { project_type: 'Internal Tool' },
  })
  @IsOptional()
  metadata?: any;

  @ApiPropertyOptional({
    description: 'Key highlights or achievements during the experience.',
    type: () => [HighlightItemDto],
    example: [{ title: 'Led a team of 5 engineers', priority: 1 }],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[]; // Added

  @ApiProperty({ description: 'The date and time the record was created.' })
  @IsDateString()
  createdAt: Date;

  @ApiProperty({
    description: 'The date and time the record was last updated.',
  })
  @IsDateString()
  updatedAt: Date;
}
