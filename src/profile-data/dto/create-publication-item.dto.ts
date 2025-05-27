import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsUrl,
  IsNumber,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { HighlightItemDto } from './highlight-item.dto';

export class CreatePublicationItemDto {
  @ApiProperty({
    description: 'Title of the publication.',
    example: 'The Future of AI in Software Development',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title: string;

  @ApiPropertyOptional({
    description: 'Publisher of the publication.',
    example: 'Tech Journal Monthly',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  publisher?: string;

  @ApiPropertyOptional({
    description: 'Date of publication (ISO 8601 format).',
    example: '2023-10-01',
  })
  @IsOptional()
  @IsDateString()
  publicationDate?: string;

  @ApiPropertyOptional({
    description: 'URL of the publication if available online.',
    example: 'https://techjournal.example.com/future-of-ai',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  url?: string;

  @ApiPropertyOptional({
    description: 'Brief summary or abstract of the publication.',
    example:
      'An in-depth analysis of emerging AI trends and their impact on the software development lifecycle.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'Order in which the publication item should be displayed. Lower numbers appear first. Optional, defaults to service-defined order.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the publication item.',
    example: { isbn: '978-3-16-148410-0' },
  })
  @IsOptional()
  metadata?: Record<string, any> | null;

  @ApiPropertyOptional({
    description: 'Array of highlights for the publication item.',
    type: () => [HighlightItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[];
}
