import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SkillItemDto {
  @ApiProperty({
    description: 'Unique identifier for the skill item.',
    example: 'clqj4e5fgh0002c9m5wxyz6789',
  })
  id: string;

  @ApiProperty({
    description: 'Name of the skill.',
    example: 'TypeScript',
  })
  skill_name: string;

  @ApiPropertyOptional({
    description: 'Category of the skill.',
    example: 'Programming Language',
  })
  category?: string;

  @ApiPropertyOptional({
    description: 'Proficiency level of the skill.',
    example: 'Advanced',
  })
  proficiency?: string;

  @ApiProperty({
    description: 'Display order of the skill item.',
    example: 1,
    type: Number,
  })
  display_order: number;

  @ApiProperty({
    description: 'Timestamp of when the skill item was created.',
    example: '2023-03-01T09:00:00.000Z',
  })
  created_at: Date;

  @ApiProperty({
    description: 'Timestamp of when the skill item was last updated.',
    example: '2023-03-02T14:30:00.000Z',
  })
  updated_at: Date;
}
