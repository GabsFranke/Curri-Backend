import { createMiddleware } from 'langchain';
import { isGraphBubbleUp } from '@langchain/langgraph';
import { type BaseChatModel } from '@langchain/core/language_models/chat_models';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { type LoggerService } from '../../../logger/logger.service';
import { quotaEventEmitter } from '../../utils/quota-event-emitter';

export interface QuotaFallbackOptions {
  llmProxyService: {
    handleQuotaError: (
      error: unknown,
      provider: string,
      context?: { userId?: string; taskId?: string },
    ) => { shouldFallback: boolean; fallbackProvider: string | null };
  };
  /** Provider of the primary model, reported to handleQuotaError */
  providerName?: string;
  /** Model to retry on when the primary is out of quota */
  fallbackModel?: BaseChatModel | null;
  logger?: LoggerService;
  agentName?: string;
}

const QUOTA_ERROR_NAMES = [
  'ThrottlingException',
  'ServiceQuotaExceededException',
  'TooManyRequestsException',
];

const QUOTA_ERROR_MESSAGES = [
  ...QUOTA_ERROR_NAMES,
  'Too many requests', // AWS Bedrock throttling message
  'rate_limit_exceeded',
  'insufficient_quota',
];

/** Whether an error says the provider is out of quota or is throttling. */
export function isQuotaError(error: unknown): boolean {
  const message = getErrorMessage(error);
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String(error.name)
      : '';
  return (
    QUOTA_ERROR_NAMES.some((candidate) => name.includes(candidate)) ||
    QUOTA_ERROR_MESSAGES.some((candidate) => message.includes(candidate))
  );
}

export function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/**
 * On a quota or throttling error: tells the UI, tells the admin through
 * handleQuotaError, and retries the call on the fallback model when there
 * is one. Any other error, and every abort, passes through.
 */
export function createQuotaFallbackMiddleware(opts: QuotaFallbackOptions) {
  return createMiddleware({
    name: 'QuotaFallbackMiddleware',
    wrapModelCall: async (request, handler) => {
      try {
        return await handler(request);
      } catch (error) {
        const signal = (request.runtime as { signal?: AbortSignal }).signal;
        if (
          isAbort(error, signal) ||
          isGraphBubbleUp(error) ||
          !isQuotaError(error)
        ) {
          throw error;
        }

        const context = (request.runtime.context ?? {}) as {
          userId?: string;
          sessionId?: string;
          taskId?: string;
        };
        opts.logger?.warn(
          `Quota error from ${opts.providerName ?? 'unknown'}: ${getErrorMessage(error)}`,
        );
        quotaEventEmitter.emitQuotaEvent({
          type: 'QUOTA_WARNING',
          agentName: opts.agentName ?? 'Curri',
          message: 'Experiencing high demand. Please wait...',
          sessionId: context.sessionId,
          taskId: context.taskId,
        });

        // Never sent to the user: which provider is out of quota is ours to know.
        const decision = opts.llmProxyService.handleQuotaError(
          error,
          opts.providerName ?? 'unknown',
          { userId: context.userId, taskId: context.taskId },
        );
        if (!decision.shouldFallback || !opts.fallbackModel) {
          throw error;
        }

        opts.logger?.log(
          `Retrying on fallback provider: ${decision.fallbackProvider ?? 'unknown'}`,
        );
        return handler({ ...request, model: opts.fallbackModel });
      }
    },
  });
}
