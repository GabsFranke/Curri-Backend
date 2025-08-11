import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';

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

      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();

      // Note: This would require access to LangGraph's internal methods
      // For now, we log the issue and let the system handle it
      this.logger.warn(
        `State reset requested for thread ${threadId} - manual intervention may be required`,
      );
    } catch (error) {
      this.logger.error(`Failed to reset state for thread ${threadId}:`, error);
      throw error;
    }
  }

  /**
   * Validate state structure
   */
  validateState(state: any): boolean {
    try {
      if (!state) {
        this.logger.error('State is null or undefined');
        return false;
      }

      if (!Array.isArray(state.messages)) {
        this.logger.error('State.messages is not an array');
        return false;
      }

      // Check for duplicate or corrupted messages
      const messageIds = new Set();
      for (const message of state.messages) {
        if (!message || typeof message !== 'object') {
          this.logger.error('Invalid message object in state');
          return false;
        }

        // Check for message ID duplicates (if they have IDs)
        if (message.id) {
          if (messageIds.has(message.id)) {
            this.logger.error(`Duplicate message ID found: ${message.id}`);
            return false;
          }
          messageIds.add(message.id);
        }
      }

      return true;
    } catch (error) {
      this.logger.error('Error validating state:', error);
      return false;
    }
  }

  /**
   * Clean corrupted state by removing duplicates and invalid messages
   */
  cleanState(state: any): any {
    try {
      if (!this.validateState(state)) {
        this.logger.warn('Attempting to clean corrupted state');

        // Ensure messages is an array
        if (!Array.isArray(state.messages)) {
          state.messages = [];
        }

        // Remove duplicate messages and invalid entries
        const seenMessages = new Set();
        state.messages = state.messages.filter((message: any) => {
          if (!message || typeof message !== 'object') {
            return false;
          }

          // Create a simple hash of the message to detect duplicates
          const messageHash = JSON.stringify({
            role: message.role,
            content: message.content,
            timestamp: message.timestamp,
          });

          if (seenMessages.has(messageHash)) {
            this.logger.debug('Removing duplicate message');
            return false;
          }

          seenMessages.add(messageHash);
          return true;
        });

        this.logger.log(
          `Cleaned state: removed ${seenMessages.size - state.messages.length} duplicate/invalid messages`,
        );
      }

      return state;
    } catch (error) {
      this.logger.error('Error cleaning state:', error);
      // Return a minimal valid state
      return {
        messages: [],
        context: state?.context || {},
        current_goal: state?.current_goal || '',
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
