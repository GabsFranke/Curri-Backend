import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class HighlightItemDto {
  @ApiProperty({
    description: 'Unique ID for the highlight.',
    example: 'h1g2h3l4-i5g6-7890-1234-567890abcdef',
  })
  @IsUUID()
  id: string;

  @ApiProperty({
    description: 'Text content of the highlight.',
    example: 'Led a team of 5 engineers.',
  })
  @IsString()
  @IsNotEmpty()
  text: string;

  @ApiPropertyOptional({
    description: 'Optional metadata for the highlight.',
    example: { relevance_score: 0.9 },
  })
  @IsOptional()
  metadata?: Record<string, unknown>;
}
