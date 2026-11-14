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
}
