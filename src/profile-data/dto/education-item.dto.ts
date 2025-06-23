import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class EducationItemDto {
  @ApiProperty({
    description: 'Unique identifier for the education item.',
    example: 'clqj4c3yh0000c9m5h3f0g9k7',
  })
  id: string;

  @ApiProperty({
    description:
      'Name of the educational institution. Corresponds to `institution_name` in the Prisma model.',
    example: 'State University',
  })
  institution_name: string;

  @ApiPropertyOptional({
    description:
      'Degree obtained or expected. Corresponds to `degree_name` in the Prisma model.',
    example: "Bachelor's Degree",
  })
  degree_name?: string;

  @ApiPropertyOptional({
    description: 'Field of study.',
    example: 'Computer Science',
  })
  field_of_study?: string;

  @ApiPropertyOptional({
    description: 'Start date of education (ISO 8601 format).',
    example: '2018-09-01T00:00:00.000Z',
  })
  start_date?: Date;

  @ApiPropertyOptional({
    description:
      'End date of education (ISO 8601 format). Can be null if ongoing.',
    example: '2022-06-01T00:00:00.000Z',
    nullable: true,
  })
  end_date?: Date | null;

  @ApiPropertyOptional({
    description: 'Grade or GPA obtained.',
    example: '3.8/4.0',
  })
  grade?: string;

  @ApiPropertyOptional({
    description: 'Additional details or activities related to the education.',
    example: "Thesis on AI ethics, Dean's List, Member of Coding Club",
  })
  description?: string;

  @ApiProperty({
    description: 'Display order of the education item within a profile.',
    example: 1,
    type: Number,
  })
  display_order: number;

  @ApiPropertyOptional({
    description:
      'AI-generated metadata for the education item. Can store any relevant structured data.',
    example: {
      source: 'linkedin_import',
      confidence: 0.9,
      original_text: 'B.S. in CS',
    },
    type: 'object',
    additionalProperties: true,
  })
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'AI-generated or user-curated highlights for the education item.',
    type: [String],
    example: [
      'Graduated with Summa Cum Laude honors.',
      'Published thesis on "Advanced Compiler Optimizations".',
    ],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[] | null;

  @ApiProperty({
    description: 'Timestamp of when the education item was created.',
    example: '2023-01-15T10:30:00.000Z',
  })
  created_at: Date;

  @ApiProperty({
    description: 'Timestamp of when the education item was last updated.',
    example: '2023-01-16T11:00:00.000Z',
  })
  updated_at: Date;
}
