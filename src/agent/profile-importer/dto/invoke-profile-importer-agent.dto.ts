import { IsString, IsOptional, IsEnum } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class InvokeProfileImporterAgentDto {
  @ApiPropertyOptional({ description: 'Existing chat session ID.' })
  @IsString()
  @IsOptional()
  sessionId?: string;

  @ApiPropertyOptional({
    description: 'Initial user message accompanying the PDF.',
  })
  @IsString()
  @IsOptional()
  userMessage?: string;

  @ApiProperty({
    enum: ['fast', 'quality'],
    description: 'Selected model group for processing.',
  })
  @IsEnum(['fast', 'quality'])
  selectedModelGroup: 'fast' | 'quality';
}
