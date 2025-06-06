import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, IsArray } from 'class-validator';

export class UpdateAboutMeDto {
  @ApiPropertyOptional({
    description:
      'A more detailed description about the user, their experiences, and goals.',
    example:
      'Throughout my career, I have focused on backend development, utilizing Node.js and Python...',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    description: 'AI-generated metadata related to the about me section.',
    example: { generationSource: 'llm-v2', confidenceScore: 0.85 },
  })
  @IsOptional()
  metadata?: any; // Or Record<string, unknown>

  @ApiPropertyOptional({
    description: 'AI-generated highlights for the about me section.',
    type: [String],
    example: [
      'Led a team of 5 engineers to deliver a critical project on time.',
      'Passionate about creating scalable backend systems.',
    ],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}
