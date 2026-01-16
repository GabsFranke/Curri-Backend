import { AgentExecutionError } from './agent-execution.error';

/**
 * Error class for specialist-level execution errors
 */
export class SpecialistExecutionError extends AgentExecutionError {
  constructor(
    message: string,
    public readonly specialist: string,
    public readonly operation: string,
    context?: Record<string, unknown>,
  ) {
    super(message, 'specialist', specialist, context);
    this.name = 'SpecialistExecutionError';

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, SpecialistExecutionError);
    }
  }

  /**
   * Returns a JSON representation of the error for logging
   */
  toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      specialist: this.specialist,
      operation: this.operation,
    };
  }

  /**
   * Returns a user-friendly error message
   */
  getUserMessage(): string {
    return `Unable to complete the ${this.operation} operation. Please try again or contact support if the issue persists.`;
  }
}
