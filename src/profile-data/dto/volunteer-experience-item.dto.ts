import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class VolunteerExperienceItemDto {
  @ApiProperty({
    description: 'Unique identifier for the volunteer experience item.',
    example: 'clqj4i9jkl0006c9m5uvwx2345',
  })
  id: string;

  @ApiProperty({
    description: 'Name of the organization.',
    example: 'Community Food Bank',
  })
  organization: string;

  @ApiProperty({
    description: 'Your role or title in the volunteer position.',
    example: 'Event Coordinator Assistant',
  })
  role: string;

  @ApiProperty({
    description:
      'Display order of the volunteer experience item within a list.',
    example: 1,
    type: Number,
  })
  display_order: number;
  @ApiPropertyOptional({
    description: 'The cause or area of focus for the volunteer work.',
    example: 'Hunger Relief',
  })
  cause?: string;

  @ApiPropertyOptional({
    description: 'Start date of the volunteer experience (ISO 8601 format).',
    example: '2022-07-01T00:00:00.000Z',
    nullable: true,
  })
  start_date?: Date | null;

  @ApiPropertyOptional({
    description:
      'End date of the volunteer experience (ISO 8601 format). Can be null if ongoing.',
    example: '2023-01-01T00:00:00.000Z',
    nullable: true,
  })
  end_date?: Date | null;

  @ApiPropertyOptional({
    description: 'Description of your responsibilities and achievements.',
    example:
      'Assisted in organizing fundraising events and coordinating volunteer schedules. Helped increase event attendance by 15%.',
  })
  description?: string;

  @ApiPropertyOptional({
    description: 'AI-generated highlights of the volunteer experience.',
    type: [String],
    example: [
      'Organized a successful fundraising event.',
      'Recruited 20+ volunteers.',
    ],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  highlights?: string[] | null;

  @ApiPropertyOptional({
    description:
      'Optional metadata, can be used for AI-generated content, versioning, or other extended information.',
    example: {
      source: 'ai_enhancement_v1',
      confidence: 0.92,
      notes: 'User-verified',
    },
    type: 'object',
    additionalProperties: true,
  })
  metadata?: Record<string, unknown>;
  @ApiProperty({
    description: 'Timestamp of when the volunteer experience item was created.',
    example: '2022-06-01T09:00:00.000Z',
  })
  created_at: Date;

  @ApiProperty({
    description:
      'Timestamp of when the volunteer experience item was last updated.',
    example: '2022-06-05T15:00:00.000Z',
  })
  updated_at: Date;
}
