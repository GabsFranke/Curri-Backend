import { createMiddleware } from 'langchain';
import { isGraphBubbleUp } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { type BaseMessage } from '@langchain/core/messages';
import type { ChatGenerationChunk, ChatResult } from '@langchain/core/outputs';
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

/** The methods of a chat model that produce a reply, which differ per provider. */
interface ModelInternals {
  _generate: (...args: unknown[]) => Promise<ChatResult>;
  _streamResponseChunks: (
    ...args: unknown[]
  ) => AsyncGenerator<ChatGenerationChunk>;
  _streamChatModelEvents: (
    ...args: unknown[]
  ) => AsyncGenerator<{ event: string; responseMetadata?: object }>;
}

/**
 * A Bedrock reply names no model, so a call the fallback answered would be
 * priced as the primary model. This makes the model put its own name in the
 * response metadata of what it returns, which is where the billing reads it,
 * whichever way the call is read (whole, in chunks or as stream events). The
 * model is changed in place: the agent finds the fallback by identity.
 */
export function stampModelName(model: BaseChatModel, name?: string): void {
  if (!name) {
    return;
  }
  const internals = model as unknown as ModelInternals;
  const proto = BaseChatModel.prototype as unknown as ModelInternals;
  const stamp = (message: BaseMessage) => {
    message.response_metadata = {
      ...message.response_metadata,
      model_name: name,
    };
  };

  const generate = internals._generate.bind(
    model,
  ) as ModelInternals['_generate'];
  internals._generate = async (...args) => {
    const result = await generate(...args);
    result.generations.forEach((generation) => stamp(generation.message));
    return result;
  };

  // A model that cannot stream keeps no stream method: one would make the
  // chat model try to stream it
  const streamsChunks =
    internals._streamResponseChunks !== proto._streamResponseChunks;
  const streamsEvents =
    internals._streamChatModelEvents !== proto._streamChatModelEvents;
  if (streamsChunks) {
    const chunks = internals._streamResponseChunks.bind(
      model,
    ) as ModelInternals['_streamResponseChunks'];
    internals._streamResponseChunks = async function* (...args) {
      // The chunks of a reply are merged, and merging joins strings: stamp one
      let stamped = false;
      for await (const chunk of chunks(...args)) {
        if (!stamped) {
          stamp(chunk.message);
          stamped = true;
        }
        yield chunk;
      }
    };
  }
  if (streamsChunks || streamsEvents) {
    const events = internals._streamChatModelEvents.bind(
      model,
    ) as ModelInternals['_streamChatModelEvents'];
    internals._streamChatModelEvents = async function* (...args) {
      for await (const event of events(...args)) {
        yield event.event === 'message-finish'
          ? {
              ...event,
              responseMetadata: { ...event.responseMetadata, model_name: name },
            }
          : event;
      }
    };
  }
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
