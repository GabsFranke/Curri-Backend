import { AgentExecutionError } from './agent-execution.error';

/**
 * Error class for coordinator-level execution errors
 */
export class CoordinatorExecutionError extends AgentExecutionError {
  constructor(
    message: string,
    public readonly coordinator: string,
    public readonly task: string,
    context?: Record<string, unknown>,
  ) {
    super(message, 'coordinator', coordinator, context);
    this.name = 'CoordinatorExecutionError';

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, CoordinatorExecutionError);
    }
  }

  /**
   * Returns a JSON representation of the error for logging
   */
  toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      coordinator: this.coordinator,
      task: this.task,
    };
  }

  /**
   * Returns a user-friendly error message
   */
  getUserMessage(): string {
    return `Unable to complete the ${this.task} operation. Please try again or contact support if the issue persists.`;
  }
}
