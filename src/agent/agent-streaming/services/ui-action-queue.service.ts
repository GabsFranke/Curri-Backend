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
      timer: NodeJS.Timeout | null;
    }
  >();

  constructor(private readonly logger: LoggerService) {
    this.logger.setPath('agent/ui-action-queue');
  }

  /**
   * Queue a UI action with smart deduplication and debouncing
   *
   * Strategy:
   * - Actions with meaningful payloads (optimistic updates) → Always queued, never deduplicated
   * - Actions without payloads (refresh triggers) → Deduplicated by key (last wins)
   * - Emits after 100ms of no new actions to batch parallel tool calls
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
        timer: null,
      });
    }

    const queue = this.queues.get(sessionId)!;
    const shouldDedupe = this.shouldDeduplicate(uiAction);

    if (shouldDedupe) {
      // Deduplicate: replace previous action with same key
      const dedupeKey = this.getDedupeKey(uiAction);
      const existingIndex = queue.dedupeMap.get(dedupeKey);

      if (existingIndex !== undefined) {
        // Replace existing action (last wins)
        this.logger.debug(
          `Deduplicating UI action: ${uiAction.type} (key: ${dedupeKey})`,
        );
        queue.actions[existingIndex] = {
          action: uiAction,
          tier,
          agentName,
          timestamp: Date.now(),
        };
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

    // Clear existing timer
    if (queue.timer) {
      clearTimeout(queue.timer);
    }

    // Debounce: emit after 100ms of silence
    queue.timer = setTimeout(() => {
      this.flushQueue(sessionId, subscriber);
    }, 100);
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

  private flushQueue(
    sessionId: string,
    subscriber: ReplaySubject<string>,
  ): void {
    const queue = this.queues.get(sessionId);
    if (!queue || queue.actions.length === 0) return;

    this.logger.debug(
      `Flushing ${queue.actions.length} UI actions for session ${sessionId}`,
    );

    // Emit all actions in order
    for (const { action, tier, agentName } of queue.actions) {
      subscriber.next(
        JSON.stringify({
          event: 'ui_action',
          data: { ...action, tier, agentName },
        }),
      );
    }

    // Clear queue
    queue.actions = [];
    queue.dedupeMap.clear();
    queue.timer = null;
  }

  /**
   * Force immediate flush (useful for end of stream)
   *
   * Rate-limits emissions to prevent frontend freeze.
   * Emits max 1 action per 50ms to avoid overwhelming the frontend.
   *
   * Note: This is async and will delay stream completion slightly
   * if many actions are queued, but prevents frontend lag/freeze.
   */
  async forceFlush(
    sessionId: string,
    subscriber: ReplaySubject<string>,
  ): Promise<void> {
    const queue = this.queues.get(sessionId);
    if (queue?.timer) {
      clearTimeout(queue.timer);
      queue.timer = null;
    }

    if (!queue || queue.actions.length === 0) return;

    this.logger.debug(
      `Force flushing ${queue.actions.length} UI actions for session ${sessionId} with rate limiting`,
    );

    // Rate-limit: emit max 1 action per 50ms to prevent frontend freeze
    for (let i = 0; i < queue.actions.length; i++) {
      const { action, tier, agentName } = queue.actions[i];

      subscriber.next(
        JSON.stringify({
          event: 'ui_action',
          data: { ...action, tier, agentName },
        }),
      );

      // Add delay between emissions (except for last one)
      if (i < queue.actions.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    // Clear queue
    queue.actions = [];
    queue.dedupeMap.clear();
  }

  /**
   * Cleanup queue for a session
   */
  cleanup(sessionId: string): void {
    const queue = this.queues.get(sessionId);
    if (queue?.timer) {
      clearTimeout(queue.timer);
    }
    this.queues.delete(sessionId);
    this.logger.debug(`Cleaned up UI action queue for session ${sessionId}`);
  }
}
