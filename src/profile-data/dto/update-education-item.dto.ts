import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsDateString,
  MaxLength,
  MinLength,
  IsObject,
  IsArray,
  IsNumber,
  IsUUID,
} from 'class-validator';

export class UpdateEducationItemDto {
  @ApiProperty({
    description: 'The unique identifier of the education item to update.',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsUUID()
  id: string;
  @ApiPropertyOptional({
    description: 'Name of the educational institution.',
    example: 'State University',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  institution_name?: string;

  @ApiPropertyOptional({
    description: 'Degree obtained or expected.',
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
  field_of_study?: string;

  @ApiPropertyOptional({
    description: 'Start date of education (ISO 8601 format).',
    example: '2018-09-01',
  })
  @IsOptional()
  @IsDateString()
  start_date?: string;

  @ApiPropertyOptional({
    description:
      'End date of education (ISO 8601 format). Can be null if ongoing.',
    example: '2022-06-01',
  })
  @IsOptional()
  @IsDateString()
  end_date?: string | null;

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
    description: 'Order in which the education item should be displayed.',
    example: 1,
    type: Number,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Optional metadata for the education item.',
    type: 'object',
    example: { custom_field: 'Custom Value Updated' },
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Optional highlights for the education item.',
    type: [String],
    example: ['Graduated with honors.', 'President of the Debate Club.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}
