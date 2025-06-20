import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsNumber,
  IsArray,
  IsUUID,
} from 'class-validator';

export class UpdateAwardItemDto {
  @ApiProperty({
    description: 'The unique identifier of the award item to update.',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsUUID()
  id: string;
  @ApiPropertyOptional({
    description: 'Title of the award or honor.',
    example: 'Top Innovator Award',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    description: 'Organization or entity that presented the award.',
    example: 'Global Tech Awards',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  awarder?: string;

  @ApiPropertyOptional({
    description: 'Date the award was received (ISO 8601 format).',
    example: '2024-01-10',
  })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({
    description: 'Description or details about the award.',
    example: 'Awarded for developing a groundbreaking new feature.',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Order in which the award item should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Optional metadata for the award item.',
    type: 'object',
    example: { custom_field: 'Updated Value' },
    additionalProperties: true,
  })
  @IsOptional()
  metadata?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description: 'Optional highlights for the award item.',
    type: [String],
    example: ['Employee of the Month.', 'Innovation Challenge Winner.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}
