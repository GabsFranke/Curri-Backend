import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { UiActionDto } from '../../dto/ui-action.dto';
import { LoggerService } from 'src/logger/logger.service';

interface QueuedAction {
  action: UiActionDto;
  tier?: string;
  agentName?: string;
  timestamp: number;
}

@Injectable()
export class UiActionQueueService {
  private queues = new Map<
    string,
    {
      actions: QueuedAction[];
      dedupeMap: Map<string, number>; // key -> index in actions array
      isProcessing: boolean;
      subscriber: ReplaySubject<string> | null;
    }
  >();

  private readonly EMIT_DELAY_MS = 50; // Delay between emissions

  constructor(private readonly logger: LoggerService) {
    this.logger.setPath('agent/ui-action-queue');
  }

  /**
   * Queue a UI action with smart deduplication and continuous processing
   *
   * Strategy:
   * - Actions with meaningful payloads (optimistic updates) → Always queued, never deduplicated
   * - Actions without payloads (refresh triggers) → Deduplicated by key (last wins)
   * - Continuously processes queue with 50ms delay between emissions to prevent frontend freeze
   * - Deduplication happens at queue time - if same key exists, replace it instead of adding new
   */
  queueAction(
    sessionId: string,
    uiAction: UiActionDto,
    subscriber: ReplaySubject<string>,
    tier?: string,
    agentName?: string,
  ): void {
    if (!this.queues.has(sessionId)) {
      this.queues.set(sessionId, {
        actions: [],
        dedupeMap: new Map(),
        isProcessing: false,
        subscriber: null,
      });
    }

    const queue = this.queues.get(sessionId)!;
    queue.subscriber = subscriber; // Store subscriber for continuous processing

    const shouldDedupe = this.shouldDeduplicate(uiAction);

    if (shouldDedupe) {
      // Deduplicate: replace previous action with same key
      const dedupeKey = this.getDedupeKey(uiAction);
      const existingIndex = queue.dedupeMap.get(dedupeKey);

      if (existingIndex !== undefined && existingIndex < queue.actions.length) {
        // Replace existing action (last wins)
        this.logger.debug(
          `Deduplicating UI action: ${uiAction.type} (key: ${dedupeKey}) - replacing at index ${existingIndex}`,
        );
        queue.actions[existingIndex] = {
          action: uiAction,
          tier,
          agentName,
          timestamp: Date.now(),
        };
        // Don't start processing - it's already running or will run
        return;
      } else {
        // New action, add to queue
        const index = queue.actions.length;
        queue.actions.push({
          action: uiAction,
          tier,
          agentName,
          timestamp: Date.now(),
        });
        queue.dedupeMap.set(dedupeKey, index);
        this.logger.debug(
          `Queuing deduplicatable UI action: ${uiAction.type} (key: ${dedupeKey}) at index ${index}`,
        );
      }
    } else {
      // Don't deduplicate: always add to queue
      this.logger.debug(
        `Queuing UI action without deduplication: ${uiAction.type}`,
      );
      queue.actions.push({
        action: uiAction,
        tier,
        agentName,
        timestamp: Date.now(),
      });
    }

    // Start processing if not already running
    // Use setImmediate to defer to next event loop tick, allowing all synchronous
    // queueAction calls to complete first (critical for parallel tool calls)
    if (!queue.isProcessing) {
      queue.isProcessing = true;
      setImmediate(() => {
        void this.processQueue(sessionId);
      });
    }
  }

  /**
   * Determine if an action should be deduplicated
   *
   * Deduplicate (refresh triggers):
   * - TEMPLATE_UPDATED: Just triggers SWR revalidation
   * - TEMPLATE_CREATED: Just triggers navigation
   * - FOCUS_CV: Just triggers navigation
   *
   * Don't deduplicate (has meaningful payload):
   * - UPDATE_CV_SECTION: Contains section content for optimistic update
   * - PROFILE_ITEMS_STAGED: Contains created/updated items
   * - UPDATE_PROFILE_ITEM: Contains item data
   * - UPDATE_STATE: Contains state data
   * - SHOW_SNACKBAR: Each message is unique
   * - REDIRECT: Each path might be different
   */
  private shouldDeduplicate(uiAction: UiActionDto): boolean {
    const deduplicatableTypes = [
      'TEMPLATE_UPDATED',
      'TEMPLATE_CREATED',
      'FOCUS_CV',
    ];

    return deduplicatableTypes.includes(uiAction.type);
  }

  /**
   * Generate deduplication key for actions that should be deduplicated
   */
  private getDedupeKey(uiAction: UiActionDto): string {
    switch (uiAction.type) {
      case 'TEMPLATE_UPDATED':
      case 'TEMPLATE_CREATED':
        return `${uiAction.type}:${String(uiAction.payload?.templateId) || 'unknown'}`;
      case 'FOCUS_CV':
        return `${uiAction.type}:${String(uiAction.payload?.cvId) || 'unknown'}`;
      default:
        // Fallback (shouldn't reach here if shouldDeduplicate is correct)
        return `${uiAction.type}:${uiAction.id}`;
    }
  }

  /**
   * Continuously process the queue, emitting one action at a time with delays
   */
  private async processQueue(sessionId: string): Promise<void> {
    const queue = this.queues.get(sessionId);
    if (!queue || !queue.subscriber) {
      // Reset flag if queue doesn't exist
      if (queue) queue.isProcessing = false;
      return;
    }

    while (queue.actions.length > 0) {
      // Get next action (FIFO)
      const queuedAction = queue.actions.shift()!;
      const { action, tier, agentName } = queuedAction;

      // Rebuild dedupe map after shift (indices changed)
      if (this.shouldDeduplicate(action)) {
        queue.dedupeMap.clear();
        queue.actions.forEach((qa, idx) => {
          if (this.shouldDeduplicate(qa.action)) {
            const key = this.getDedupeKey(qa.action);
            queue.dedupeMap.set(key, idx);
          }
        });
      }

      // Emit action
      this.logger.debug(
        `Emitting UI action: ${action.type} (${queue.actions.length} remaining in queue)`,
      );

      queue.subscriber.next(
        JSON.stringify({
          event: 'ui_action',
          data: { ...action, tier, agentName },
        }),
      );

      // Wait before processing next action (if there is one)
      if (queue.actions.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.EMIT_DELAY_MS));
      }
    }

    queue.isProcessing = false;
    this.logger.debug(`Queue processing complete for session ${sessionId}`);
  }

  /**
   * Force immediate flush (useful for end of stream)
   *
   * Waits for any ongoing processing to complete, then processes remaining actions.
   */
  async forceFlush(
    sessionId: string,
    subscriber: ReplaySubject<string>,
  ): Promise<void> {
    const queue = this.queues.get(sessionId);
    if (!queue) return;

    // Update subscriber in case it changed
    queue.subscriber = subscriber;

    // If already processing, wait for it to finish
    if (queue.isProcessing) {
      this.logger.debug(
        `Waiting for ongoing queue processing to complete for session ${sessionId}`,
      );

      // Poll until processing is done
      while (queue.isProcessing) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }

    // Process any remaining actions
    if (queue.actions.length > 0) {
      this.logger.debug(
        `Force flushing ${queue.actions.length} remaining UI actions for session ${sessionId}`,
      );
      await this.processQueue(sessionId);
    }
  }

  /**
   * Cleanup queue for a session
   */
  cleanup(sessionId: string): void {
    this.queues.delete(sessionId);
    this.logger.debug(`Cleaned up UI action queue for session ${sessionId}`);
  }
}
