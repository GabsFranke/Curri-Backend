import * as path from 'path';
import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
} from '@langchain/core/messages';
import { addPromptCachePoint } from '../add-prompt-cache-point.util';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import { type AgentState } from '../../../types/agent-state';

// The converter ChatBedrockConverse runs on every request. @langchain/aws does
// not export it, so load it from the module chat_models.cjs requires.
const { convertToConverseMessages } = jest.requireActual<{
  convertToConverseMessages: (messages: BaseMessage[]) => {
    converseSystem: unknown[];
  };
}>(
  path.join(
    path.dirname(require.resolve('@langchain/aws')),
    'utils',
    'message_inputs.cjs',
  ),
);

describe('addPromptCachePoint', () => {
  const staticPrompt = 'You are the job analyst. Follow these rules.';
  const claudeModelId = 'us.anthropic.claude-haiku-5-5';

  const createState = (context?: Record<string, unknown>): AgentState =>
    ({
      messages: [new HumanMessage('Hello'), new AIMessage('Hi there!')],
      context,
      routing: { context: {} },
      specialist_messages: [],
    }) as unknown as AgentState;

  const build = (context?: Record<string, unknown>): Promise<BaseMessage[]> =>
    buildAgentMessages(staticPrompt, createState(context));

  it('splits the system message into static prompt, cache point and context for Claude on bedrock', async () => {
    const messages = await build({ cvId: 'cv-123' });
    const merged = messages[0].content as string;

    const prepared = addPromptCachePoint(messages, 'bedrock', claudeModelId);
    const system = prepared[0];

    expect(SystemMessage.isInstance(system)).toBe(true);
    expect(system.content).toEqual([
      { type: 'text', text: staticPrompt },
      { type: 'cache_point', cachePoint: { type: 'default' } },
      { type: 'text', text: merged.slice(staticPrompt.length) },
    ]);
    // The context block keeps its separator, so the text reads as before
    const blocks = system.content as Array<{ text?: string }>;
    expect(blocks[2].text).toMatch(/^\n\n---\n\n<working_context>/);
    expect(blocks.map((b) => b.text ?? '').join('')).toBe(merged);
    expect(system.additional_kwargs).toEqual(messages[0].additional_kwargs);
    // History is untouched
    expect(prepared.slice(1)).toEqual(messages.slice(1));
  });

  it('becomes text, cachePoint, text Converse system blocks in the @langchain/aws converter', async () => {
    const messages = await build({ cvId: 'cv-123' });
    const merged = messages[0].content as string;

    const { converseSystem } = convertToConverseMessages(
      addPromptCachePoint(messages, 'bedrock', claudeModelId),
    );

    expect(converseSystem).toEqual([
      { text: staticPrompt },
      { cachePoint: { type: 'default' } },
      { text: merged.slice(staticPrompt.length) },
    ]);
  });

  it('accepts a Claude model id without a cross-region prefix', async () => {
    const messages = await build({ cvId: 'cv-123' });

    const prepared = addPromptCachePoint(
      messages,
      'bedrock',
      'anthropic.claude-sonnet-4-5-20250929-v1:0',
    );

    expect(Array.isArray(prepared[0].content)).toBe(true);
  });

  it('omits the context block when the system message is only the static prompt', async () => {
    const messages = await build();

    const prepared = addPromptCachePoint(messages, 'bedrock', claudeModelId);

    expect(prepared[0].content).toEqual([
      { type: 'text', text: staticPrompt },
      { type: 'cache_point', cachePoint: { type: 'default' } },
    ]);
  });

  it.each(['openai', 'gemini', 'anthropic', 'bedrock-glm', undefined])(
    'leaves the plain string system message for provider %s',
    async (provider) => {
      const messages = await build({ cvId: 'cv-123' });
      const merged = messages[0].content as string;

      const prepared = addPromptCachePoint(messages, provider, claudeModelId);

      expect(prepared).toBe(messages);
      expect(prepared[0].content).toBe(merged);
    },
  );

  it.each(['amazon.nova-pro-v1:0', undefined])(
    'leaves the plain string system message for bedrock model %s',
    async (modelId) => {
      const messages = await build({ cvId: 'cv-123' });
      const merged = messages[0].content as string;

      const prepared = addPromptCachePoint(messages, 'bedrock', modelId);

      expect(prepared).toBe(messages);
      expect(prepared[0].content).toBe(merged);
    },
  );

  it('leaves a system message without a recorded static prompt length alone', () => {
    const system = new SystemMessage('Some other system prompt');

    const prepared = addPromptCachePoint([system], 'bedrock', claudeModelId);

    expect(prepared[0]).toBe(system);
  });
});
