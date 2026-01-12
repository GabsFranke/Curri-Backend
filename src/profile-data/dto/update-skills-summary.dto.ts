import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, MaxLength, IsArray } from 'class-validator';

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
      'Optional list of key skills and competencies as bullet points.',
    type: 'array',
    items: { type: 'string' },
    example: ['Proficient in project management.', 'Strong analytical skills.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[] | null;
}
