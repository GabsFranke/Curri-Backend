import { IsNotEmpty, IsString, IsOptional, IsIn } from 'class-validator';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';

export class InvokeAgentDto {
  // Agent to invoke (supervisor, coordinator, or specialist)
  // When set to 'supervisor', uses hierarchical routing
  // When set to specific agent ID, directly invokes that agent (poweruser mode)
  // This field is required - there is no default value
  @IsNotEmpty()
  @IsString()
  target_agent_id: string;

  @IsNotEmpty()
  @IsString()
  session_id: string;

  @IsNotEmpty()
  @IsString()
  user_message: string;

  @IsOptional()
  @IsString()
  provider?: string;

  @IsOptional()
  @IsIn(['fast', 'quality'])
  model_group?: 'fast' | 'quality';

  // Context is not validated here - it's parsed and validated manually in the controller
  // This is because it comes as a JSON string from FormData
  @IsOptional()
  context?: InvokeAgentContextDto | string | Record<string, unknown>;
}
