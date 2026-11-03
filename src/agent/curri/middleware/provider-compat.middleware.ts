import { createMiddleware } from 'langchain';
import { type AIMessage, ToolMessage } from '@langchain/core/messages';
import { detectToolCalls } from '../../utils/tool-call-detection.util';
import { dropUnsignedReasoning } from './drop-unsigned-reasoning.util';
import { filterMessagesForProvider } from './filter-messages-for-provider.util';
import { liftToolImages } from './lift-tool-images.util';
import {
  normalizeToolCalls,
  repairToolCallHistory,
} from './tool-call-recovery.util';

export interface ProviderCompatOptions {
  /** The provider name of the model of a request (the fallback model may differ) */
  getProviderName: (model: unknown) => string | undefined;
  /** Whether the model of a request can view images (the fallback model may differ) */
  supportsMedia: (model: unknown) => boolean;
}

/** No text and no tool call; reasoning alone counts as empty. */
function isEmptyReply(reply: AIMessage): boolean {
  const detection = detectToolCalls(reply);
  return (
    !detection.hasTextContent &&
    !detection.hasToolCalls &&
    (reply.invalid_tool_calls?.length ?? 0) === 0
  );
}

/**
 * Provider fixes around each model call: the history sent is repaired and
 * filtered for the request's provider (unsigned reasoning blocks dropped,
 * see dropUnsignedReasoning), the images tools returned reach the
 * model as images, and a reply whose tool call was written as text, or has
 * broken arguments, becomes one the tool node can answer. An empty reply to a
 * tool result would end the turn with the work half done, so it is asked for
 * once more.
 */
export function createProviderCompatMiddleware(opts: ProviderCompatOptions) {
  return createMiddleware({
    name: 'ProviderCompatMiddleware',
    wrapModelCall: async (request, handler) => {
      const messages = liftToolImages(
        filterMessagesForProvider(
          dropUnsignedReasoning(repairToolCallHistory(request.messages)),
          opts.getProviderName(request.model),
        ),
        opts.supportsMedia(request.model),
      );
      const ask = async () =>
        normalizeToolCalls(
          await handler({ ...request, messages }),
          request.tools,
        );
      const response = await ask();
      const last = request.messages[request.messages.length - 1];
      return ToolMessage.isInstance(last) && isEmptyReply(response)
        ? ask()
        : response;
    },
  });
}
