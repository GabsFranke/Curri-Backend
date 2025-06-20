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
} from 'class-validator';

export class CreateProjectItemDto {
  @ApiProperty({
    description: 'Name of the project.',
    example: 'Personal Portfolio Website',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  project_name: string;

  @ApiPropertyOptional({
    description: 'Your role in the project.',
    example: 'Lead Developer & Designer',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  role?: string;

  @ApiPropertyOptional({
    description: 'URL of the project if available.',
    example: 'https://myportfolio.example.com',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  project_url?: string;

  @ApiPropertyOptional({
    description:
      'Detailed description of the project, your contributions, and outcomes.',
    example:
      'Designed and developed a responsive personal portfolio using React and Next.js, showcasing my skills and projects. Implemented CI/CD for deployment.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Order in which the project item should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the project.',
    example: { techStack: ['React', 'Node.js'] },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description: 'Highlights of the project.',
    type: [String],
    example: [
      'Led a team of 5 developers.',
      'Delivered project ahead of schedule.',
    ],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];
}
