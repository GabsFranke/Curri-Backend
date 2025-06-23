import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class PublicationItemDto {
  @ApiProperty({
    description: 'Unique identifier for the publication item.',
    example: 'clqj4h8ijk0005c9m5tuvw7890',
  })
  id: string;

  @ApiProperty({
    description: 'Title of the publication.',
    example: 'The Future of AI in Software Development',
  })
  title: string;

  @ApiPropertyOptional({
    description: 'Publisher of the publication.',
    example: 'Tech Journal Monthly',
  })
  publisher?: string;

  @ApiPropertyOptional({
    description: 'Date of publication (ISO 8601 format).',
    example: '2023-10-01T00:00:00.000Z',
    nullable: true,
  })
  publication_date?: Date | null;

  @ApiPropertyOptional({
    description: 'URL of the publication if available online.',
    example: 'https://techjournal.example.com/future-of-ai',
  })
  url?: string;

  @ApiPropertyOptional({
    description: 'Brief summary or abstract of the publication.',
    example:
      'An in-depth analysis of emerging AI trends and their impact on the software development lifecycle.',
  })
  description?: string;

  @ApiProperty({
    description: 'Display order of the publication item.',
    example: 1,
  })
  display_order: number;

  @ApiPropertyOptional({
    description: 'AI-generated metadata for the publication item.',
    example: { summary_keywords: ['AI', 'future', 'development'] },
  })
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Array of highlights for the publication item.',
    type: [String],
    example: ['Key research finding.', 'Novel methodology applied.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[] | null;

  @ApiProperty({
    description: 'Timestamp of when the publication item was created.',
    example: '2023-09-01T10:00:00.000Z',
  })
  created_at: Date;

  @ApiProperty({
    description: 'Timestamp of when the publication item was last updated.',
    example: '2023-09-05T11:30:00.000Z',
  })
  updated_at: Date;
}
