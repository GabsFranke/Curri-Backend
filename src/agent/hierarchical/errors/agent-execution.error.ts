import { type AgentTier } from '../types';

/**
 * Base error class for agent execution errors in the hierarchical architecture
 */
export class AgentExecutionError extends Error {
  constructor(
    message: string,
    public readonly tier: AgentTier,
    public readonly agentName: string,
    public readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AgentExecutionError';

    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AgentExecutionError);
    }
  }

  /**
   * Returns a JSON representation of the error for logging
   */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      message: this.message,
      tier: this.tier,
      agentName: this.agentName,
      context: this.context,
      stack: this.stack,
    };
  }

  /**
   * Returns a user-friendly error message
   */
  getUserMessage(): string {
    return `An error occurred while processing your request. Please try again.`;
  }
}
