import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsNumber,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class CreateAwardItemDto {
  @ApiProperty({
    description: 'Title of the award or honor.',
    example: 'Employee of the Month',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title: string;

  @ApiPropertyOptional({
    description: 'Organization or entity that presented the award.',
    example: 'Tech Solutions Inc.',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  awarder?: string;

  @ApiPropertyOptional({
    description: 'Date the award was received (ISO 8601 format).',
    example: '2023-06-01',
  })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({
    description: 'Description or details about the award.',
    example:
      'Recognized for outstanding performance and contributions to the team project.',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Order in which the item should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Optional metadata for the award item.',
    type: 'object',
    example: { custom_field: 'Custom Value' },
    additionalProperties: true,
  })
  @IsOptional()
  metadata?: Record<string, any> | null;

  @ApiPropertyOptional({
    description: 'Optional highlights for the award item.',
    type: [HighlightItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[];
}
