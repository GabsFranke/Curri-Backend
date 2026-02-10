import { EventEmitter } from 'events';

export interface QuotaEvent {
  type: 'QUOTA_WARNING' | 'FALLBACK_ACTIVE' | 'FALLBACK_SUCCESS';
  agentName: string;
  provider?: string;
  fallbackProvider?: string;
  message: string;
  retryDelay?: number; // Delay in milliseconds before retry
  sessionId?: string;
  taskId?: string;
}

/**
 * Global event emitter for quota-related events
 * This allows quota events to be emitted from deep in the call stack
 * without passing services through the entire graph hierarchy
 */
class QuotaEventEmitter extends EventEmitter {
  emitQuotaEvent(event: QuotaEvent): void {
    this.emit('quota-event', event);
  }

  onQuotaEvent(handler: (event: QuotaEvent) => void): void {
    this.on('quota-event', handler);
  }

  removeQuotaEventHandler(handler: (event: QuotaEvent) => void): void {
    this.removeListener('quota-event', handler);
  }
}

// Singleton instance
export const quotaEventEmitter = new QuotaEventEmitter();
