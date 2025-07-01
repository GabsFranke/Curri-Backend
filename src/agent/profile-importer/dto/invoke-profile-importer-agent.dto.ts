import {
  IsString,
  IsOptional,
  IsEnum,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlainMessage } from 'src/agent/utils/message-mapper';
import { Type } from 'class-transformer';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';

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

  @ApiPropertyOptional({
    description: 'Context for the agent invocation',
    type: () => InvokeAgentContextDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => InvokeAgentContextDto)
  context?: InvokeAgentContextDto;
}
