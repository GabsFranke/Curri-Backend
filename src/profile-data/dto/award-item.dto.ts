import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class AwardItemDto {
  @ApiProperty({
    description: 'Unique identifier for the award item.',
    example: 'clqj4g7hij0004c9m5lmno5678',
  })
  id: string;

  @ApiProperty({
    description: 'Title of the award or honor.',
    example: 'Employee of the Month',
  })
  title: string;

  @ApiPropertyOptional({
    description: 'Organization or entity that presented the award.',
    example: 'Tech Solutions Inc.',
  })
  awarder?: string;

  @ApiPropertyOptional({
    description: 'Date the award was received (ISO 8601 format).',
    example: '2023-06-01T00:00:00.000Z',
    nullable: true,
  })
  date?: Date | null;

  @ApiPropertyOptional({
    description: 'Description or details about the award.',
    example:
      'Recognized for outstanding performance and contributions to the team project.',
  })
  description?: string;

  @ApiProperty({
    description: 'Display order of the award item.',
    example: 1,
  })
  display_order: number;

  @ApiPropertyOptional({
    description: 'AI-generated metadata for the award item.',
    example: { source: 'linkedin_import', confidence: 0.9 },
  })
  metadata?: any; // Prisma Json can be any, Record<string, unknown> is too restrictive

  @ApiPropertyOptional({
    description: 'Optional highlights for the award item.',
    type: [String],
    example: ['Top Performer Q1 2023.', 'Innovation Award 2022.'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[];

  @ApiProperty({
    description: 'Timestamp of when the award item was created.',
    example: '2023-05-01T11:00:00.000Z',
  })
  createdAt: Date;

  @ApiProperty({
    description: 'Timestamp of when the award item was last updated.',
    example: '2023-05-02T12:00:00.000Z',
  })
  updatedAt: Date;
}
