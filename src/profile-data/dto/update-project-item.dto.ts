import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsUrl,
  IsNumber,
  IsObject,
  IsArray,
  IsUUID,
} from 'class-validator';

export class UpdateProjectItemDto {
  @ApiProperty({
    description: 'The unique identifier of the project item to update.',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsUUID()
  id: string;
  @ApiPropertyOptional({
    description: 'Name of the project.',
    example: 'Personal Portfolio Website V2',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  project_name?: string;

  @ApiPropertyOptional({
    description: 'Your role in the project.',
    example: 'Lead Developer & UI/UX Designer',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  role?: string;

  @ApiPropertyOptional({
    description: 'URL of the project if available.',
    example: 'https://myportfolio-v2.example.com',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  project_url?: string;

  @ApiPropertyOptional({
    description:
      'Detailed description of the project, your contributions, and outcomes.',
    example:
      'Upgraded portfolio with a new design system and added case studies for recent projects.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
  @ApiPropertyOptional({
    description: 'Order in which the project item should be displayed.',
    example: 1,
    type: Number,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the project.',
    example: { techStack: ['React', 'Node.js', 'TypeScript'] },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description: 'Highlights of the project.',
    type: [String],
    example: [
      'Improved performance by 20%.',
      'Integrated new payment gateway.',
    ],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}
