import { InvokeAgentDto } from 'src/agent/dto/invoke-agent.dto';

export class InvokeProfileBuilderAgentDto extends InvokeAgentDto {
  // Inherits all properties from InvokeAgentDto including:
  // - target_agent_id: string
  // - session_id: string
  // - user_message: string
  // - selected_model_group: 'fast' | 'quality'
  // - context?: InvokeAgentContextDto
}
