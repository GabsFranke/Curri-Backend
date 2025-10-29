export class SessionSummaryDto {
  id: string; // sessionId
  titlePreview: string; // e.g., first few words of the first user message or agent response
  lastActivity: Date;
  messageCount?: number;
  lastAgentType?: string | null;

  // Initial context - captured when session was created
  initialContext?: {
    cvId?: string | null;
    cvName?: string | null;
    jobTitle?: string | null;
    companyName?: string | null;
    jobDescription?: string | null;
    jobPostUrl?: string | null;
  };
}
