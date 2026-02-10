export interface TransactionMetadata {
  description?: string;
  paddleTransactionId?: string;
  paddleSubscriptionId?: string;
  agentTaskId?: string;
  sessionId?: string;
  modelName?: string;
  promptTokens?: number;
  completionTokens?: number;
  isPromotional?: boolean; // Flag for promotional credits (e.g., waitlist bonus)
}
