import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsDateString,
  MaxLength,
  MinLength,
  IsObject,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class CreateEducationItemDto {
  @ApiProperty({
    description: 'Name of the educational institution.',
    example: 'State University',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  institution_name: string;

  @ApiPropertyOptional({
    description: 'Degree name obtained or expected.',
    example: "Bachelor's Degree",
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  degree_name?: string;

  @ApiPropertyOptional({
    description: 'Field of study.',
    example: 'Computer Science',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fieldOfStudy?: string;

  @ApiPropertyOptional({
    description: 'Start date of education (ISO 8601 format).',
    example: '2018-09-01',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description:
      'End date of education (ISO 8601 format). Can be null if ongoing.',
    example: '2022-06-01',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string | null;

  @ApiPropertyOptional({
    description: 'Grade or GPA obtained.',
    example: '3.8/4.0',
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  grade?: string;

  @ApiPropertyOptional({
    description: 'Additional details or activities related to the education.',
    example: "Thesis on AI ethics, Dean's List, Member of Coding Club",
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'Order in which this education item should be displayed. Lower numbers appear first. Defaults to order of creation if not specified.',
    example: 1,
    type: Number,
  })
  @IsOptional()
  // @IsInt() // or @IsNumber() depending on whether it must be an integer
  // @Min(0) // Optional: if you want to enforce non-negative
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Optional metadata for the education item.',
    type: 'object',
    example: { custom_field: 'Custom Value' },
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  metadata?: any;

  @ApiPropertyOptional({
    description: 'Optional highlights for the education item.',
    type: () => [HighlightItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[];
}
