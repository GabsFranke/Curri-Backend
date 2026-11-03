import { createMiddleware } from 'langchain';
import { isGraphBubbleUp } from '@langchain/langgraph';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { type LoggerService } from '../../../logger/logger.service';
import { quotaEventEmitter } from '../../utils/quota-event-emitter';
import { isAbort, isQuotaError } from './quota-fallback.middleware';

/** Linear backoff, 15 s, 30 s, 45 s: a throttled Bedrock key needs about 30 s. */
const MAX_QUOTA_RETRIES = 3;
const BACKOFF_STEP_MS = 15_000;

/** Resolves after `ms`; rejects at once when the run is aborted. */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () =>
      Object.assign(new Error('The run was aborted'), { name: 'AbortError' });
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Waits and tries again when the provider throttles the call: 3 retries, 15 s
 * more each time, telling the UI with the delay before each wait. Sits inside
 * the quota fallback, so the fallback model is tried only when the retries
 * are used up. Any other error, and every abort, passes through.
 */
export function createQuotaRetryMiddleware(
  opts: { agentName?: string; logger?: LoggerService } = {},
) {
  return createMiddleware({
    name: 'QuotaRetryMiddleware',
    wrapModelCall: async (request, handler) => {
      const signal = (request.runtime as { signal?: AbortSignal }).signal;
      for (let retry = 1; ; retry++) {
        try {
          return await handler(request);
        } catch (error) {
          if (
            retry > MAX_QUOTA_RETRIES ||
            isAbort(error, signal) ||
            isGraphBubbleUp(error) ||
            !isQuotaError(error)
          ) {
            throw error;
          }
          const delayMs = BACKOFF_STEP_MS * retry;
          const context = (request.runtime.context ?? {}) as {
            sessionId?: string;
            taskId?: string;
          };
          opts.logger?.warn(
            `Quota error (retry ${retry}/${MAX_QUOTA_RETRIES} in ${delayMs / 1000}s): ${getErrorMessage(error)}`,
          );
          quotaEventEmitter.emitQuotaEvent({
            type: 'QUOTA_WARNING',
            agentName: opts.agentName ?? 'Curri',
            message: 'Experiencing high demand. Please wait...',
            retryDelay: delayMs,
            sessionId: context.sessionId,
            taskId: context.taskId,
          });
          await wait(delayMs, signal);
        }
      }
    },
  });
}
