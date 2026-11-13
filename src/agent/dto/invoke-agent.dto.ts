import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsIn,
  MaxLength,
} from 'class-validator';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';
import {
  THINKING_LEVELS,
  type ModelGroup,
  type ThinkingLevel,
} from 'src/models-config/types';

export class InvokeAgentDto {
  // Accepted for older clients and ignored: every chat is answered by Curri
  @IsOptional()
  @IsString()
  target_agent_id?: string;

  @IsNotEmpty()
  @IsString()
  session_id: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(100000)
  user_message: string;

  @IsOptional()
  @IsString()
  provider?: string;

  @IsOptional()
  @IsIn(['fast', 'quality', 'best'])
  model_group?: ModelGroup;

  @IsOptional()
  @IsIn(THINKING_LEVELS)
  thinking_level?: ThinkingLevel;

  // Context is not validated here - it's parsed and validated manually in the controller
  // This is because it comes as a JSON string from FormData
  @IsOptional()
  context?: InvokeAgentContextDto | string | Record<string, unknown>;
}
