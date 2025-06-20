import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsUrl,
  IsNumber,
  IsArray,
  IsUUID,
} from 'class-validator';

export class UpdatePublicationItemDto {
  @ApiProperty({
    description: 'The unique identifier of the publication item to update.',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsUUID()
  id: string;
  @ApiPropertyOptional({
    description: 'Title of the publication.',
    example: 'The Evolving Landscape of AI in Modern Software Engineering',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    description: 'Publisher of the publication.',
    example: 'International Journal of Software Innovation',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  publisher?: string;

  @ApiPropertyOptional({
    description: 'Date of publication (ISO 8601 format).',
    example: '2024-01-15',
  })
  @IsOptional()
  @IsDateString()
  publication_date?: string;

  @ApiPropertyOptional({
    description: 'URL of the publication if available online.',
    example: 'https://ijsi.example.com/evolving-ai-landscape',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  url?: string;

  @ApiPropertyOptional({
    description: 'Brief summary or abstract of the publication.',
    example:
      'Updated abstract: This paper explores the paradigm shifts in software engineering due to advanced AI integration.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
  @ApiPropertyOptional({
    description: 'Display order of the publication item.',
    example: 1,
    type: Number,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the publication item.',
    example: { isbn: '978-3-16-148410-0' },
  })
  @IsOptional()
  metadata?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description: 'Array of highlights for the publication item.',
    type: [String],
    example: ['Groundbreaking research in field X.', 'Cited over 100 times.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}
