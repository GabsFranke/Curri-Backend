import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import {
  isAIMessage,
  type AIMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import type { LLMResult } from '@langchain/core/outputs';

/** Reports each finished model call it sees: the AIMessage the model returned. */
export class BillingCallbackHandler extends BaseCallbackHandler {
  name = 'curri-run-billing';
  // Awaited, and a failure ends the run: insufficient funds stops it
  awaitHandlers = true;
  raiseError = true;

  constructor(private readonly onCall: (message: AIMessage) => Promise<void>) {
    super();
  }

  async handleLLMEnd(output: LLMResult): Promise<void> {
    const message = (
      output.generations?.[0]?.[0] as { message?: BaseMessage } | undefined
    )?.message;
    if (message && isAIMessage(message)) {
      await this.onCall(message);
    }
  }
}
