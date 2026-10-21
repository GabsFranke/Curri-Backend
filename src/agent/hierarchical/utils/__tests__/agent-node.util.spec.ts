import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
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

describe('executeAgentNode tool-call recovery', () => {
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;

  const config: AgentNodeConfig = {
    agentType: 'specialist',
    agentName: 'cv_assembler',
    systemPrompt: 'You assemble CVs.',
    allowedNodes: ['__end__'],
    provider: 'bedrock',
  };

  const malformedName = 'data</arg_key><arg_value>{...}';

  const stateWith = (messages: BaseMessage[]) =>
    ({
      messages,
      context: {},
      routing: { context: {} },
      specialist_messages: [],
    }) as unknown as AgentState;

  /** A model that records the messages it is invoked with. */
  const replyingLlm = (reply: AIMessage) => {
    const calls: BaseMessage[][] = [];
    const llm = {
      invoke: jest.fn((messages: BaseMessage[]) => {
        calls.push(messages);
        return Promise.resolve(reply);
      }),
      bindTools: (): BaseChatModel => llm,
    } as unknown as BaseChatModel;
    return { llm, calls };
  };

  const getCvById = tool(() => '', {
    name: 'get_cv_by_id',
    description: 'Get a CV',
    schema: z.object({ cvId: z.string().optional() }),
  });

  it('sends a malformed tool name from history as a name the provider accepts', async () => {
    const state = stateWith([
      new HumanMessage('Assemble my CV'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'tooluse_1', name: malformedName, args: {} }],
      }),
      new ToolMessage({
        content: 'Error: Tool call failed',
        name: '[MALFORMED_XML_SYNTAX]',
        tool_call_id: 'tooluse_1',
      }),
    ]);
    const model = replyingLlm(new AIMessage('Retrying the call properly.'));

    await executeAgentNode(state, model.llm, logger, config);

    const sent = model.calls[0];
    expect((sent[2] as AIMessage).tool_calls?.[0].name).toBe(
      'malformed_tool_call',
    );
    expect((sent[3] as ToolMessage).name).toBe('malformed_tool_call');
    expect((state.messages[1] as AIMessage).tool_calls?.[0].name).toBe(
      malformedName,
    );
  });

  it('returns a tool call written as text as a real tool call', async () => {
    const model = replyingLlm(
      new AIMessage(
        '<tool_call>{"name":"get_cv_by_id","args":{"cvId":"cv-1"}}</tool_call>',
      ),
    );

    const update = await executeAgentNode(
      stateWith([new HumanMessage('Show my CV')]),
      model.llm,
      logger,
      config,
    );

    const reply = update.messages[0] as AIMessage;
    expect(reply.content).toBe('');
    expect(reply.name).toBe('cv_assembler');
    expect(reply.tool_calls).toEqual([
      expect.objectContaining({ name: 'get_cv_by_id', args: { cvId: 'cv-1' } }),
    ]);
  });

  it.each([
    [
      '"arguments"',
      '{"name":"get_cv_by_id","arguments":{"cvId":"cv-1"}}',
      { cvId: 'cv-1' },
    ],
    ['args: null', '{"name":"get_cv_by_id","args":null}', {}],
    ['no args', '{"name":"get_cv_by_id"}', {}],
  ])(
    'returns a tool call written as text with %s as a call to the bound tool',
    async (_, json, args) => {
      const model = replyingLlm(
        new AIMessage(`<tool_call>${json}</tool_call>`),
      );

      const update = await executeAgentNode(
        stateWith([new HumanMessage('Show my CV')]),
        model.llm,
        logger,
        { ...config, tools: [getCvById] },
      );

      expect((update.messages[0] as AIMessage).tool_calls).toEqual([
        expect.objectContaining({ name: 'get_cv_by_id', args }),
      ]);
    },
  );
});
