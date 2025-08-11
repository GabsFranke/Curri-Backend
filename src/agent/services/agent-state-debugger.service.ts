import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';
import { ConversationalAgentState } from '../types/conversational-agent-state';

export interface StateSnapshot {
  threadId: string;
  checkpointId: string;
  timestamp: Date;
  state: ConversationalAgentState;
  metadata?: Record<string, unknown>;
  nodeExecutions: NodeExecution[];
}

export interface NodeExecution {
  nodeName: string;
  timestamp: Date;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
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
    metadata?: Record<string, unknown>,
  ): void {
    try {
      const snapshot: StateSnapshot = {
        threadId,
        checkpointId: this.generateCheckpointId(),
        timestamp: new Date(),
        state: this.deepClone(state) as ConversationalAgentState,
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
    input: Record<string, unknown>,
    output: Record<string, unknown>,
    duration?: number,
    error?: string,
  ): void {
    try {
      const execution: NodeExecution = {
        nodeName,
        timestamp: new Date(),
        input: this.sanitizeForLogging(input) as Record<string, unknown>,
        output: this.sanitizeForLogging(output) as Record<string, unknown>,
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
      const memoryUsage = this.calculateMemoryUsage(
        currentState,
        checkpoint as unknown as Record<string, unknown>,
      );

      const debugInfo: StateDebugInfo = {
        currentState,
        stateHistory,
        nodeExecutions,
        stateValidation,
        memoryUsage: memoryUsage as {
          messagesCount: number;
          stateSize: number;
          checkpointSize?: number;
        },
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
  async getCheckpointHistory(
    threadId: string,
  ): Promise<Array<Record<string, unknown>>> {
    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      const checkpoints = [];

      // Get all checkpoints for this thread
      for await (const checkpoint of checkpointer.list({
        configurable: { thread_id: threadId },
      })) {
        const checkpointTyped = checkpoint as {
          config?: { configurable?: { checkpoint_id?: string } };
          checkpoint?: {
            ts?: string;
            channel_values?: Record<string, unknown>;
          };
          metadata?: Record<string, unknown>;
        };
        checkpoints.push({
          checkpointId:
            checkpointTyped.config?.configurable?.checkpoint_id || 'unknown',
          timestamp: checkpointTyped.checkpoint?.ts || new Date().toISOString(),
          state: checkpointTyped.checkpoint?.channel_values || {},
          metadata: checkpointTyped.metadata || {},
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
          const msgTyped = msg as {
            constructor: { name: string };
            content: unknown;
          };
          const msgType = msgTyped.constructor.name;
          const content =
            typeof msgTyped.content === 'string'
              ? msgTyped.content.substring(0, 100) +
                (msgTyped.content.length > 100 ? '...' : '')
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
  getDebugSummary(): Record<string, unknown> {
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

        const messageTyped = message as {
          role?: string;
          content?: unknown;
          timestamp?: unknown;
        };
        const hash = JSON.stringify({
          role: messageTyped.role,
          content: messageTyped.content,
          timestamp: messageTyped.timestamp,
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
    checkpoint?: Record<string, unknown>,
  ): Record<string, unknown> {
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

  private deepClone(obj: unknown): unknown {
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch {
      return obj; // Return original if cloning fails
    }
  }

  private sanitizeForLogging(obj: unknown): unknown {
    if (!obj) return obj;

    try {
      const sanitized = this.deepClone(obj);

      // Remove or truncate large content
      if (typeof sanitized === 'object' && sanitized !== null) {
        this.truncateLargeFields(sanitized as Record<string, unknown>);
      }

      return sanitized;
    } catch {
      return '[Unable to sanitize]';
    }
  }

  private truncateLargeFields(
    obj: Record<string, unknown>,
    maxLength = 500,
  ): void {
    if (!obj || typeof obj !== 'object') return;

    for (const key in obj) {
      if (typeof obj[key] === 'string' && obj[key].length > maxLength) {
        obj[key] = obj[key].substring(0, maxLength) + '... [truncated]';
      } else if (typeof obj[key] === 'object' && obj[key] !== null) {
        this.truncateLargeFields(
          obj[key] as Record<string, unknown>,
          maxLength,
        );
      }
    }
  }

  private estimateObjectSize(obj: unknown): number {
    try {
      return JSON.stringify(obj).length;
    } catch {
      return 0;
    }
  }

  private estimateMemoryUsage(map: Map<string, unknown[]>): number {
    let total = 0;
    for (const [, items] of map) {
      total += this.estimateObjectSize(items);
    }
    return total;
  }
}
