import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HighlightItemDto } from './highlight-item.dto';

export class ProjectItemDto {
  @ApiProperty({
    description: 'Unique identifier for the project item.',
    example: 'clqj4d4ef0001c9m5abcd1234',
  })
  id: string;

  @ApiProperty({
    description: 'Name of the project.',
    example: 'Personal Portfolio Website',
  })
  projectName: string;

  @ApiPropertyOptional({
    description: 'Your role in the project.',
    example: 'Lead Developer & Designer',
  })
  role?: string;

  @ApiPropertyOptional({
    description: 'URL of the project if available.',
    example: 'https://myportfolio.example.com',
  })
  projectUrl?: string;

  @ApiPropertyOptional({
    description:
      'Detailed description of the project, your contributions, and outcomes.',
    example:
      'Designed and developed a responsive personal portfolio using React and Next.js, showcasing my skills and projects. Implemented CI/CD for deployment.',
  })
  description?: string;

  @ApiPropertyOptional({
    description: 'Display order of the project item.',
    example: 1,
  })
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Additional metadata for the project.',
    example: { techStack: ['React', 'Node.js'] },
    type: 'object', // Keep type for Swagger, but allow 'any' in code
    additionalProperties: true,
  })
  metadata?: any;

  @ApiPropertyOptional({
    description: 'AI-generated highlights for the project item.',
    type: () => [HighlightItemDto],
    example: [
      { id: 'highlight1', text: 'Key achievement in project X' },
      {
        id: 'highlight2',
        text: 'Another important contribution',
        metadata: { sentiment: 'positive' },
      },
    ],
  })
  highlights?: HighlightItemDto[];

  @ApiProperty({
    description: 'Timestamp of when the project item was created.',
    example: '2023-02-01T10:00:00.000Z',
  })
  createdAt: Date;

  @ApiProperty({
    description: 'Timestamp of when the project item was last updated.',
    example: '2023-02-05T12:30:00.000Z',
  })
  updatedAt: Date;
}
