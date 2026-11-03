import type { AgentMiddleware } from 'langchain';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AIMessage } from '@langchain/core/messages';
import { BillingCallbackHandler } from '../billing/billing-callback-handler';

type WrapModelCall = NonNullable<AgentMiddleware['wrapModelCall']>;

/**
 * deepagents writes its summary with the request's own model, the streaming
 * chat model, so LangGraph streams the summary call as one of Curri's model
 * calls: the chat would show the summary as Curri's reply and bill it there.
 * This runs the summary on a copy of that model tagged `nostream`, which
 * LangGraph leaves out of the stream; the model call itself gets the request's
 * model back. In chat, `onCall` bills the summary. A headless run passes no
 * `onCall`: the callbacks on its invoke still see the call and bill it.
 */
export function keepSummaryOffStream<T extends AgentMiddleware>(
  middleware: T,
  onCall?: (message: AIMessage) => Promise<void>,
): T {
  const wrap = middleware.wrapModelCall;
  if (!wrap) {
    return middleware;
  }
  const wrapModelCall: WrapModelCall = (request, handler) => {
    const model = request.model as BaseChatModel & { profile?: unknown };
    const summaryModel = Object.assign(
      model.withConfig({
        tags: ['nostream'],
        ...(onCall && { callbacks: [new BillingCallbackHandler(onCall)] }),
      }),
      // deepagents reads the context size off the model's profile
      { profile: model.profile },
    );
    return wrap({ ...request, model: summaryModel }, (inner) =>
      handler({ ...inner, model: request.model }),
    );
  };
  return { ...middleware, wrapModelCall };
}
