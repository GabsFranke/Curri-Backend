export interface AgentMessageOutput {
  type: string;
  content: string;
}

export class AgentResponseDto {
  sessionId: string;
  agentMessages: AgentMessageOutput[];
  status: string;
  suggestionData?: any;
}
