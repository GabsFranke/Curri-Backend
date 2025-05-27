import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsDateString,
  IsNumber,
  IsObject,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class UpdateExperienceItemDto {
  @ApiPropertyOptional({
    description: 'The job title or role.',
    example: 'Senior Software Engineer',
  })
  @IsOptional()
  @IsString()
  job_title?: string;

  @ApiPropertyOptional({
    description: 'The company name.',
    example: 'Innovative Tech LLC',
  })
  @IsOptional()
  @IsString()
  company_name?: string;

  @ApiPropertyOptional({
    description: 'The location of the company.',
    example: 'Remote',
  })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional({
    description: 'The start date of the experience.',
    example: '2020-02-01',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'The end date of the experience. Null if current.',
    example: '2023-01-15',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'A description of the role and responsibilities.',
    example: 'Led a team of developers and architected new features.',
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
