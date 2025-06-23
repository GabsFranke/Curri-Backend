import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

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

  @ApiPropertyOptional({
    description: 'Display order for the experience item.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'The start date of the experience.',
    example: '2020-01-15T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  start_date?: Date;

  @ApiPropertyOptional({
    description: 'The end date of the experience. Null if current.',
    example: '2022-01-15T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  end_date?: Date;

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
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Key highlights or achievements during the experience.',
    type: [String],
    example: ['Led a team of 5 engineers.', 'Successfully launched product X.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[] | null;

  @ApiProperty({ description: 'The date and time the record was created.' })
  @IsDateString()
  created_at: Date;

  @ApiProperty({
    description: 'The date and time the record was last updated.',
  })
  @IsDateString()
  updated_at: Date;
}
