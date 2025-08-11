import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';
import { ConversationalAgentState } from '../types/conversational-agent-state';

export interface StateSnapshot {
  threadId: string;
  checkpointId: string;
  timestamp: Date;
  state: ConversationalAgentState;
  metadata?: Record<string, any>;
  nodeExecutions: NodeExecution[];
}

export interface NodeExecution {
  nodeName: string;
  timestamp: Date;
  input: any;
  output: any;
  duration?: number;
  error?: string;
}

export interface StateDebugInfo {
  currentState: ConversationalAgentState;
  stateHistory: StateSnapshot[];
  nodeExecutions: NodeExecution[];
  stateValidation: {
    isValid: boolean;
    issues: string[];
    warnings: string[];
  };
  memoryUsage: {
    messagesCount: number;
    stateSize: number;
    checkpointSize?: number;
  };
}

@Injectable()
export class AgentStateDebuggerService {
  private stateSnapshots = new Map<string, StateSnapshot[]>();
  private nodeExecutions = new Map<string, NodeExecution[]>();

  constructor(
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/services/agent-state-debugger');
  }

  /**
   * Capture a state snapshot for debugging
   */
  captureStateSnapshot(
    threadId: string,
    state: ConversationalAgentState,
    metadata?: Record<string, any>,
  ): void {
    try {
      const snapshot: StateSnapshot = {
        threadId,
        checkpointId: this.generateCheckpointId(),
        timestamp: new Date(),
        state: this.deepClone(state),
        metadata,
        nodeExecutions: this.getNodeExecutions(threadId),
      };

      if (!this.stateSnapshots.has(threadId)) {
        this.stateSnapshots.set(threadId, []);
      }

      const snapshots = this.stateSnapshots.get(threadId)!;
      snapshots.push(snapshot);

      // Keep only last 10 snapshots per thread to prevent memory issues
      if (snapshots.length > 10) {
        snapshots.shift();
      }

      this.logger.debug(
        `State snapshot captured for thread ${threadId}`,
        JSON.stringify({
          checkpointId: snapshot.checkpointId,
          messagesCount: state.messages?.length || 0,
          stateKeys: Object.keys(state),
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to capture state snapshot for thread ${threadId}:`,
        error,
      );
    }
  }

  /**
   * Record node execution for debugging
   */
  recordNodeExecution(
    threadId: string,
    nodeName: string,
    input: any,
    output: any,
    duration?: number,
    error?: string,
  ): void {
    try {
      const execution: NodeExecution = {
        nodeName,
        timestamp: new Date(),
        input: this.sanitizeForLogging(input),
        output: this.sanitizeForLogging(output),
        duration,
        error,
      };

      if (!this.nodeExecutions.has(threadId)) {
        this.nodeExecutions.set(threadId, []);
      }

      const executions = this.nodeExecutions.get(threadId)!;
      executions.push(execution);

      // Keep only last 50 executions per thread
      if (executions.length > 50) {
        executions.shift();
      }

      this.logger.debug(
        `Node execution recorded for thread ${threadId}`,
        JSON.stringify({
          nodeName,
          duration,
          hasError: !!error,
          inputKeys:
            typeof input === 'object' ? Object.keys(input || {}) : 'primitive',
          outputKeys:
            typeof output === 'object'
              ? Object.keys(output || {})
              : 'primitive',
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to record node execution for thread ${threadId}:`,
        error,
      );
    }
  }

  /**
   * Get comprehensive debug information for a thread
   */
  async getDebugInfo(threadId: string): Promise<StateDebugInfo | null> {
    try {
      // Get current state from checkpointer
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      const checkpoint = await checkpointer.get({
        configurable: { thread_id: threadId },
      });

      if (!checkpoint) {
        this.logger.warn(`No checkpoint found for thread ${threadId}`);
        return null;
      }

      const currentState =
        checkpoint.channel_values as ConversationalAgentState;
      const stateHistory = this.stateSnapshots.get(threadId) || [];
      const nodeExecutions = this.nodeExecutions.get(threadId) || [];

      // Validate current state
      const stateValidation = this.validateState(currentState);

      // Calculate memory usage
      const memoryUsage = this.calculateMemoryUsage(currentState, checkpoint);

      const debugInfo: StateDebugInfo = {
        currentState,
        stateHistory,
        nodeExecutions,
        stateValidation,
        memoryUsage,
      };

      this.logger.log(
        `Debug info retrieved for thread ${threadId}`,
        JSON.stringify({
          snapshotsCount: stateHistory.length,
          executionsCount: nodeExecutions.length,
          isStateValid: stateValidation.isValid,
          messagesCount: currentState.messages?.length || 0,
        }),
      );

      return debugInfo;
    } catch (error) {
      this.logger.error(
        `Failed to get debug info for thread ${threadId}:`,
        error,
      );
      return null;
    }
  }

  /**
   * Get all checkpoints for a thread from the database
   */
  async getCheckpointHistory(threadId: string): Promise<any[]> {
    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      const checkpoints = [];

      // Get all checkpoints for this thread
      for await (const checkpoint of checkpointer.list({
        configurable: { thread_id: threadId },
      })) {
        checkpoints.push({
          checkpointId:
            checkpoint.config?.configurable?.checkpoint_id || 'unknown',
          timestamp: checkpoint.checkpoint?.ts || new Date().toISOString(),
          state: checkpoint.checkpoint?.channel_values || {},
          metadata: checkpoint.metadata || {},
        });
      }

      this.logger.debug(
        `Retrieved ${checkpoints.length} checkpoints for thread ${threadId}`,
      );
      return checkpoints.reverse(); // Most recent first
    } catch (error) {
      this.logger.error(
        `Failed to get checkpoint history for thread ${threadId}:`,
        error,
      );
      return [];
    }
  }

  /**
   * Print detailed state information to logs
   */
  logStateDetails(
    threadId: string,
    state: ConversationalAgentState,
    context?: string,
  ): void {
    try {
      const prefix = context ? `[${context}]` : '';

      this.logger.log(`${prefix} State Details for Thread ${threadId}:`);
      this.logger.log(`  Messages: ${state.messages?.length || 0}`);
      this.logger.log(
        `  Context Keys: ${Object.keys(state.context || {}).join(', ')}`,
      );
      this.logger.log(`  Current Goal: ${state.current_goal || 'None'}`);
      this.logger.log(`  Is Paused: ${state.is_paused || false}`);
      this.logger.log(
        `  Intermediate Steps: ${state.intermediate_steps?.length || 0}`,
      );
      this.logger.log(`  Parts: ${state.parts?.length || 0}`);
      this.logger.log(`  Steps: ${state.steps?.length || 0}`);

      // Log recent messages
      if (state.messages && state.messages.length > 0) {
        this.logger.log(`  Recent Messages:`);
        const recentMessages = state.messages.slice(-3);
        recentMessages.forEach((msg, idx) => {
          const msgType = msg.constructor.name;
          const content =
            typeof msg.content === 'string'
              ? msg.content.substring(0, 100) +
                (msg.content.length > 100 ? '...' : '')
              : '[Complex Content]';
          this.logger.log(`    ${idx + 1}. ${msgType}: ${content}`);
        });
      }

      // Log agent reasoning if present
      if (state.agent_reasoning) {
        this.logger.log(
          `  Agent Reasoning: ${state.agent_reasoning.substring(0, 200)}...`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to log state details for thread ${threadId}:`,
        error,
      );
    }
  }

  /**
   * Clear debug data for a thread (useful for cleanup)
   */
  clearThreadDebugData(threadId: string): void {
    this.stateSnapshots.delete(threadId);
    this.nodeExecutions.delete(threadId);
    this.logger.debug(`Cleared debug data for thread ${threadId}`);
  }

  /**
   * Get summary of all active debug sessions
   */
  getDebugSummary(): Record<string, any> {
    const summary = {
      activeThreads: Array.from(this.stateSnapshots.keys()),
      totalSnapshots: Array.from(this.stateSnapshots.values()).reduce(
        (sum, snapshots) => sum + snapshots.length,
        0,
      ),
      totalExecutions: Array.from(this.nodeExecutions.values()).reduce(
        (sum, executions) => sum + executions.length,
        0,
      ),
      memoryUsage: {
        snapshotsMemory: this.estimateMemoryUsage(this.stateSnapshots),
        executionsMemory: this.estimateMemoryUsage(this.nodeExecutions),
      },
    };

    this.logger.debug('Debug summary generated', JSON.stringify(summary));
    return summary;
  }

  private validateState(state: ConversationalAgentState): {
    isValid: boolean;
    issues: string[];
    warnings: string[];
  } {
    const issues: string[] = [];
    const warnings: string[] = [];

    // Check required fields
    if (!state.messages || !Array.isArray(state.messages)) {
      issues.push('messages field is missing or not an array');
    } else {
      // Check for duplicate messages
      const messageHashes = new Set();
      let duplicateCount = 0;

      for (const message of state.messages) {
        if (!message || typeof message !== 'object') {
          issues.push('Invalid message object found');
          continue;
        }

        const hash = JSON.stringify({
          role: (message as any).role,
          content: (message as any).content,
          timestamp: (message as any).timestamp,
        });

        if (messageHashes.has(hash)) {
          duplicateCount++;
        }
        messageHashes.add(hash);
      }

      if (duplicateCount > 0) {
        warnings.push(`Found ${duplicateCount} duplicate messages`);
      }

      if (state.messages.length > 100) {
        warnings.push(
          `Large message history (${state.messages.length} messages) - consider cleanup`,
        );
      }
    }

    // Check context
    if (state.context && typeof state.context !== 'object') {
      issues.push('context field should be an object');
    }

    // Check arrays
    const arrayFields: (keyof ConversationalAgentState)[] = [
      'intermediate_steps',
      'parts',
      'steps',
    ];
    for (const field of arrayFields) {
      if (state[field] && !Array.isArray(state[field])) {
        issues.push(`${field} should be an array`);
      }
    }

    return {
      isValid: issues.length === 0,
      issues,
      warnings,
    };
  }

  private calculateMemoryUsage(
    state: ConversationalAgentState,
    checkpoint?: any,
  ): any {
    const stateSize = this.estimateObjectSize(state);
    const checkpointSize = checkpoint
      ? this.estimateObjectSize(checkpoint)
      : undefined;

    return {
      messagesCount: state.messages?.length || 0,
      stateSize,
      checkpointSize,
    };
  }

  private getNodeExecutions(threadId: string): NodeExecution[] {
    return this.nodeExecutions.get(threadId) || [];
  }

  private generateCheckpointId(): string {
    return `debug_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private deepClone(obj: any): any {
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch {
      return obj; // Return original if cloning fails
    }
  }

  private sanitizeForLogging(obj: any): any {
    if (!obj) return obj;

    try {
      const sanitized = this.deepClone(obj);

      // Remove or truncate large content
      if (typeof sanitized === 'object') {
        this.truncateLargeFields(sanitized);
      }

      return sanitized;
    } catch {
      return '[Unable to sanitize]';
    }
  }

  private truncateLargeFields(obj: any, maxLength = 500): void {
    if (!obj || typeof obj !== 'object') return;

    for (const key in obj) {
      if (typeof obj[key] === 'string' && obj[key].length > maxLength) {
        obj[key] = obj[key].substring(0, maxLength) + '... [truncated]';
      } else if (typeof obj[key] === 'object') {
        this.truncateLargeFields(obj[key], maxLength);
      }
    }
  }

  private estimateObjectSize(obj: any): number {
    try {
      return JSON.stringify(obj).length;
    } catch {
      return 0;
    }
  }

  private estimateMemoryUsage(map: Map<string, any[]>): number {
    let total = 0;
    for (const [, items] of map) {
      total += this.estimateObjectSize(items);
    }
    return total;
  }
}
