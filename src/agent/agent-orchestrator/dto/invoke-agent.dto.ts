import { IsNotEmpty, IsString, IsOptional, IsIn } from 'class-validator';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';

export class InvokeAgentDto {
  @IsNotEmpty()
  @IsString()
  sessionId: string;

  @IsNotEmpty()
  @IsString()
  userMessage: string;

  @IsNotEmpty()
  @IsIn(['fast', 'quality'])
  selectedModelGroup: 'fast' | 'quality';

  @IsOptional()
  context?: InvokeAgentContextDto;
}
