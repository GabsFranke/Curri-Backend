import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsNumber,
} from 'class-validator';

export class UpdateSkillItemDto {
  @ApiPropertyOptional({
    description: 'Name of the skill.',
    example: 'TypeScript',
    minLength: 1,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  skillName?: string;

  @ApiPropertyOptional({
    description:
      'Category of the skill (e.g., Programming Language, Software, Soft Skill).',
    example: 'Programming Language',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({
    description:
      'Proficiency level of the skill (e.g., Beginner, Intermediate, Advanced, Expert).',
    example: 'Expert',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  proficiency?: string;

  @ApiPropertyOptional({
    description: 'Display order of the skill item.',
    example: 1,
    type: 'integer',
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;
}
