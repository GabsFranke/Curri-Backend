import {
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  IsArray,
  ValidateNested,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HighlightItemDto } from './highlight-item.dto';

export class UpdateSkillsSummaryDto {
  @ApiPropertyOptional({
    description:
      "A summary of the user's key skills. This maps to the 'description' field in the Prisma model.",
    example:
      'Experienced in full-stack development with a focus on TypeScript, React, and Node.js. Proficient in cloud platforms like AWS and Azure.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    description:
      'Optional metadata related to the skills summary, potentially AI-generated.',
    type: 'object',
    additionalProperties: true,
    example: { version: '1.2', generated_by: 'ai-skill-analyzer' },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Optional list of AI-generated highlights for the skills summary.',
    type: 'array',
    items: { $ref: getSchemaPath(HighlightItemDto) },
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HighlightItemDto)
  highlights?: HighlightItemDto[];
}
