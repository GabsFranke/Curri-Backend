export class SessionSummaryDto {
  id: string; // sessionId
  titlePreview: string; // e.g., first few words of the first user message or agent response
  lastActivity: Date;
  messageCount?: number;
  lastAgentType?: string | null;
}
