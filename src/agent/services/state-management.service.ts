import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';
import { getErrorMessage } from '../../common/utils/error.utils';

@Injectable()
export class StateManagementService {
  constructor(
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/services/state-management');
  }

  /**
   * Reset corrupted state for a specific thread
   */
  async resetThreadState(threadId: string): Promise<void> {
    try {
      this.logger.warn(`Resetting corrupted state for thread: ${threadId}`);

      await this.langGraphCheckpointerService.getCheckpointer();

      // Note: This would require access to LangGraph's internal methods
      // For now, we log the issue and let the system handle it
      this.logger.warn(
        `State reset requested for thread ${threadId} - manual intervention may be required`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to reset state for thread ${threadId}:`,
        getErrorMessage(error),
      );
      throw error;
    }
  }

  /**
   * Validate state structure
   */
  validateState(state: Record<string, unknown>): boolean {
    try {
      if (!state) {
        this.logger.error('State is null or undefined');
        return false;
      }

      const stateTyped = state as { messages?: unknown[] };
      if (!Array.isArray(stateTyped.messages)) {
        this.logger.error('State.messages is not an array');
        return false;
      }

      // Check for duplicate or corrupted messages
      const messageIds = new Set();
      for (const message of stateTyped.messages) {
        if (!message || typeof message !== 'object') {
          this.logger.error('Invalid message object in state');
          return false;
        }

        // Check for message ID duplicates (if they have IDs)
        const messageTyped = message as { id?: string };
        if (messageTyped.id) {
          if (messageIds.has(messageTyped.id)) {
            this.logger.error(`Duplicate message ID found: ${messageTyped.id}`);
            return false;
          }
          messageIds.add(messageTyped.id);
        }
      }

      return true;
    } catch (error) {
      this.logger.error('Error validating state:', getErrorMessage(error));
      return false;
    }
  }

  /**
   * Clean corrupted state by removing duplicates and invalid messages
   */
  cleanState(state: Record<string, unknown>): Record<string, unknown> {
    try {
      if (!this.validateState(state)) {
        this.logger.warn('Attempting to clean corrupted state');

        // Ensure messages is an array
        const stateTyped = state as { messages?: unknown[] };
        if (!Array.isArray(stateTyped.messages)) {
          stateTyped.messages = [];
        }

        // Remove duplicate messages and invalid entries
        const seenMessages = new Set();
        stateTyped.messages = stateTyped.messages.filter((message: unknown) => {
          if (!message || typeof message !== 'object') {
            return false;
          }

          // Create a simple hash of the message to detect duplicates
          const messageTyped = message as {
            role?: string;
            content?: unknown;
            timestamp?: unknown;
          };
          const messageHash = JSON.stringify({
            role: messageTyped.role,
            content: messageTyped.content,
            timestamp: messageTyped.timestamp,
          });

          if (seenMessages.has(messageHash)) {
            this.logger.debug('Removing duplicate message');
            return false;
          }

          seenMessages.add(messageHash);
          return true;
        });

        this.logger.log(
          `Cleaned state: removed ${seenMessages.size - stateTyped.messages.length} duplicate/invalid messages`,
        );
      }

      return state;
    } catch (error) {
      this.logger.error('Error cleaning state:', getErrorMessage(error));
      // Return a minimal valid state
      const stateTyped = state as { context?: unknown; current_goal?: string };
      return {
        messages: [],
        context: stateTyped?.context || {},
        current_goal: stateTyped?.current_goal || '',
        user_feedback: '',
        is_paused: false,
        agent_reasoning: '',
        intermediate_steps: [],
        parts: [],
        steps: [],
      };
    }
  }
}
