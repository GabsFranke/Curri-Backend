import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

export interface RequestContext {
  userId?: string;
  requestId?: string;
  traceId?: string;
}

@Injectable()
export class RequestContextService {
  private als = new AsyncLocalStorage<RequestContext>();

  /**
   * Run a callback with the given context
   * The context will be available to all async operations within the callback
   */
  run(context: RequestContext, callback: () => void): void {
    this.als.run(context, callback);
  }

  /**
   * Get the current request context
   * Returns undefined if called outside of a context
   */
  get(): RequestContext | undefined {
    return this.als.getStore();
  }

  /**
   * Get a specific value from the context
   */
  getUserId(): string | undefined {
    return this.als.getStore()?.userId;
  }

  getRequestId(): string | undefined {
    return this.als.getStore()?.requestId;
  }

  getTraceId(): string | undefined {
    return this.als.getStore()?.traceId;
  }

  /**
   * Set context manually (useful for background jobs, cron tasks, etc.)
   * This creates a new async context with the provided values
   */
  runWithContext(
    context: Partial<RequestContext>,
    callback: () => void | Promise<void>,
  ): void | Promise<void> {
    const fullContext: RequestContext = {
      userId: context.userId,
      requestId: context.requestId,
      traceId: context.traceId,
    };
    return this.als.run(fullContext, callback);
  }
}
