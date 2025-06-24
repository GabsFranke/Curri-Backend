import { IsString, IsOptional, IsEnum, IsArray } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlainMessage } from 'src/agent/utils/message-mapper';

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

  @IsOptional()
  @IsArray()
  chatHistory?: PlainMessage[];
}
