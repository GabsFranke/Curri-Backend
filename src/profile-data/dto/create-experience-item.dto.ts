import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsDateString,
  IsNumber,
  IsObject,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class CreateExperienceItemDto {
  @ApiProperty({
    description: 'The job title or role.',
    example: 'Software Engineer',
  })
  @IsString()
  @IsNotEmpty()
  job_title: string;

  @ApiProperty({
    description: 'The company name.',
    example: 'Tech Solutions Inc.',
  })
  @IsString()
  @IsNotEmpty()
  company_name: string;

  @ApiPropertyOptional({
    description: 'The location of the company.',
    example: 'San Francisco, CA',
  })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiProperty({
    description: 'The start date of the experience.',
    example: '2020-01-15',
  })
  @IsDateString()
  startDate: string; // Changed to string to match common API input, will be Date object in DB

  @ApiPropertyOptional({
    description: 'The end date of the experience. Null if current.',
    example: '2022-01-15',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string; // Changed to string

  @ApiPropertyOptional({
    description: 'A description of the role and responsibilities.',
    example: 'Developed and maintained web applications.',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'The display order of the experience item.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the experience item.',
    example: { project_type: 'Internal Tool' },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any> | null;

  @ApiPropertyOptional({
    description: 'Key highlights or achievements during the experience.',
    type: () => [HighlightItemDto],
    example: [{ title: 'Led a team of 5 engineers', priority: 1 }],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[];
}
