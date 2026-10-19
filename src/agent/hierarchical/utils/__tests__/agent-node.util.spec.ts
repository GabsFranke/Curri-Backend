import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, BaseMessage, HumanMessage } from '@langchain/core/messages';
import { LoggerService } from 'src/logger/logger.service';
import { executeAgentNode, AgentNodeConfig } from '../agent-node.util';
import { type AgentState } from '../../../types/agent-state';

// Call the model once, without the retry loop's backoff
jest.mock('../../../utils/invoke-with-retry.util', () => ({
  ...jest.requireActual('../../../utils/invoke-with-retry.util'),
  invokeWithRetry: jest.fn(
    (runnable: { invoke: (m: BaseMessage[]) => unknown }, m: BaseMessage[]) =>
      runnable.invoke(m),
  ),
}));

describe('executeAgentNode prompt cache point', () => {
  const systemPrompt = 'You are the job analyst. Follow these rules.';
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;

  const state = {
    messages: [new HumanMessage('Analyse this job')],
    context: { cvId: 'cv-123' },
    routing: { context: {} },
    specialist_messages: [],
  } as unknown as AgentState;

  const claudeModelId = 'us.anthropic.claude-haiku-5-5';

  /** A model that records the messages it is invoked with. */
  const recordingLlm = (respond: () => AIMessage, model?: string) => {
    const calls: BaseMessage[][] = [];
    const llm = {
      model,
      invoke: jest.fn((messages: BaseMessage[]) => {
        calls.push(messages);
        return Promise.resolve(respond());
      }),
    } as unknown as BaseChatModel;
    return { llm, calls };
  };

  const throttled = () => {
    throw new Error('ThrottlingException: Too many requests');
  };

  const baseConfig = (
    overrides: Partial<AgentNodeConfig>,
  ): AgentNodeConfig => ({
    agentType: 'specialist',
    agentName: 'job_analyst',
    systemPrompt,
    allowedNodes: ['__end__'],
    ...overrides,
  });

  it('sends the cache point to a bedrock Claude primary', async () => {
    const primary = recordingLlm(() => new AIMessage('done'), claudeModelId);

    await executeAgentNode(
      state,
      primary.llm,
      logger,
      baseConfig({ provider: 'bedrock' }),
    );

    const system = primary.calls[0][0];
    expect(Array.isArray(system.content)).toBe(true);
    expect((system.content as Array<{ type: string }>)[1]).toEqual({
      type: 'cache_point',
      cachePoint: { type: 'default' },
    });
  });

  it.each(['amazon.nova-pro-v1:0', undefined])(
    'sends the plain string to a bedrock primary with model %s',
    async (model) => {
      const primary = recordingLlm(() => new AIMessage('done'), model);

      await executeAgentNode(
        state,
        primary.llm,
        logger,
        baseConfig({ provider: 'bedrock' }),
      );

      expect(typeof primary.calls[0][0].content).toBe('string');
    },
  );

  it('resolves an unset provider to the default one for the cache point', async () => {
    const primary = recordingLlm(() => new AIMessage('done'), claudeModelId);

    await executeAgentNode(
      state,
      primary.llm,
      logger,
      baseConfig({
        llmProxyService: { getProviderName: () => 'bedrock' },
      }),
    );

    expect(Array.isArray(primary.calls[0][0].content)).toBe(true);
  });

  it('re-prepares the messages for a gemini fallback after a bedrock quota error', async () => {
    const primary = recordingLlm(throttled, claudeModelId);
    const fallback = recordingLlm(
      () => new AIMessage('from fallback'),
      'gemini-2.5-flash',
    );

    const update = await executeAgentNode(
      state,
      primary.llm,
      logger,
      baseConfig({
        provider: 'bedrock',
        fallbackLlm: fallback.llm,
        llmProxyService: {
          handleQuotaError: () => ({
            shouldFallback: true,
            fallbackProvider: 'gemini',
          }),
        },
      }),
    );

    expect(Array.isArray(primary.calls[0][0].content)).toBe(true);
    const fallbackSystem = fallback.calls[0][0];
    expect(typeof fallbackSystem.content).toBe('string');
    expect(fallbackSystem.content).toContain(systemPrompt);
    expect(fallbackSystem.content).toContain('<working_context>');
    expect(update.messages[0].content).toBe('from fallback');
  });

  it('sends the plain string to a fallback whose provider is unknown', async () => {
    const primary = recordingLlm(throttled);
    const fallback = recordingLlm(() => new AIMessage('from fallback'));

    await executeAgentNode(
      state,
      primary.llm,
      logger,
      baseConfig({
        provider: 'bedrock',
        fallbackLlm: fallback.llm,
        llmProxyService: {
          handleQuotaError: () => ({
            shouldFallback: true,
            fallbackProvider: null,
          }),
        },
      }),
    );

    expect(typeof fallback.calls[0][0].content).toBe('string');
  });

  it('sends the cache point to a bedrock Claude fallback', async () => {
    const primary = recordingLlm(throttled, 'gemini-2.5-flash');
    const fallback = recordingLlm(
      () => new AIMessage('from fallback'),
      claudeModelId,
    );

    await executeAgentNode(
      state,
      primary.llm,
      logger,
      baseConfig({
        provider: 'gemini',
        fallbackLlm: fallback.llm,
        llmProxyService: {
          handleQuotaError: () => ({
            shouldFallback: true,
            fallbackProvider: 'bedrock',
          }),
        },
      }),
    );

    expect(typeof primary.calls[0][0].content).toBe('string');
    expect(Array.isArray(fallback.calls[0][0].content)).toBe(true);
  });

  it.each(['amazon.nova-pro-v1:0', undefined])(
    'sends the plain string to a bedrock fallback with model %s',
    async (model) => {
      const primary = recordingLlm(throttled, 'gemini-2.5-flash');
      const fallback = recordingLlm(
        () => new AIMessage('from fallback'),
        model,
      );

      await executeAgentNode(
        state,
        primary.llm,
        logger,
        baseConfig({
          provider: 'gemini',
          fallbackLlm: fallback.llm,
          llmProxyService: {
            handleQuotaError: () => ({
              shouldFallback: true,
              fallbackProvider: 'bedrock',
            }),
          },
        }),
      );

      expect(typeof fallback.calls[0][0].content).toBe('string');
    },
  );
});
