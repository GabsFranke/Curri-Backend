import { AIMessage } from '@langchain/core/messages';
import { ReplaySubject } from 'rxjs';
import { AgentStreamingService } from '../agent-streaming.service';

describe('AgentStreamingService.executeAndStream', () => {
  const logger = { log: jest.fn(), debug: jest.fn(), error: jest.fn() };
  const run = { messages: [], toolCalls: [] };
  const agent = { streamEvents: jest.fn() };
  const curriAgent = { createAgent: jest.fn() };
  const curriStream = { streamTurn: jest.fn() };
  const cvThumbnailTrigger = { triggerCvThumbnailGeneration: jest.fn() };
  const uiActionQueue = {
    queueAction: jest.fn(),
    forceFlush: jest.fn(),
    cleanup: jest.fn(),
  };
  const todoService = {
    setTodoUpdateCallback: jest.fn(),
    removeTodoUpdateCallback: jest.fn(),
  };
  const usageBilling = { extractUsage: jest.fn(), billUsage: jest.fn() };
  const chatService = { addMessage: jest.fn() };
  const llmProxyService = { getModelMetadata: jest.fn() };
  let service: AgentStreamingService;
  let events: Array<{ event: string; data: unknown }>;
  let subscriber: ReplaySubject<string>;

  const initialState = {
    messages: [{ content: 'hello' }],
    context: { cvId: 'cv-1', jobTitle: 'Dev' },
  };

  const execute = (signal: AbortSignal = new AbortController().signal) =>
    service.executeAndStream(
      subscriber,
      'user-1',
      'session-1',
      initialState,
      signal,
      'task-1',
      'fast',
      'bedrock',
      'claude-x',
      4096,
      undefined,
      undefined,
      undefined,
      undefined,
      'low',
    );

  beforeEach(() => {
    jest.clearAllMocks();
    agent.streamEvents.mockResolvedValue(run);
    curriAgent.createAgent.mockResolvedValue(agent);
    curriStream.streamTurn.mockResolvedValue(undefined);
    service = new AgentStreamingService(
      logger as never,
      curriAgent as never,
      curriStream as never,
      {} as never,
      cvThumbnailTrigger as never,
      uiActionQueue as never,
      todoService as never,
      usageBilling as never,
      chatService as never,
      llmProxyService as never,
    );
    chatService.addMessage.mockResolvedValue({ success: true });
    llmProxyService.getModelMetadata.mockImplementation((id: string) =>
      id === 'sonnet-id'
        ? { name: 'Claude Sonnet' }
        : id === 'haiku-id'
          ? { name: 'Claude Haiku' }
          : undefined,
    );
    usageBilling.extractUsage.mockReturnValue({
      model: 'claude-x',
      promptTokens: 50,
      completionTokens: 10,
    });
    usageBilling.billUsage.mockResolvedValue(0.5);
    subscriber = new ReplaySubject<string>();
    events = [];
    subscriber.subscribe((raw) =>
      events.push(JSON.parse(raw) as (typeof events)[number]),
    );
  });

  it('runs Curri on the curri: thread with the context and user ids', async () => {
    await execute();

    expect(curriAgent.createAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        sessionId: 'session-1',
        taskId: 'task-1',
        modelGroup: 'fast',
        provider: 'bedrock',
        thinkingLevel: 'low',
      }),
    );
    const [input, config] = agent.streamEvents.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(input).toBe(initialState);
    expect(config).toMatchObject({
      version: 'v3',
      configurable: { thread_id: 'curri:session-1' },
      context: {
        cvId: 'cv-1',
        jobTitle: 'Dev',
        userId: 'user-1',
        sessionId: 'session-1',
        taskId: 'task-1',
      },
    });
    // deepagents' own recursion limit (10,000) applies
    expect(config).not.toHaveProperty('recursionLimit');
    expect(curriStream.streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({ run, taskId: 'task-1', modelName: 'claude-x' }),
    );
  });

  it('always ends the stream and schedules thumbnails', async () => {
    await execute();

    expect(events.at(-1)).toEqual({
      event: 'end',
      data: { status: 'COMPLETE' },
    });
    expect(cvThumbnailTrigger.triggerCvThumbnailGeneration).toHaveBeenCalled();
    expect(todoService.removeTodoUpdateCallback).toHaveBeenCalledWith(
      'session-1',
    );
    expect(uiActionQueue.cleanup).toHaveBeenCalledWith('session-1');
  });

  it('sends an error event when the turn fails', async () => {
    curriStream.streamTurn.mockRejectedValue(new Error('boom'));

    await execute();

    expect(events.map((e) => e.event)).toEqual(['error', 'end']);
  });

  it('sends no error event when the task was aborted', async () => {
    const controller = new AbortController();
    curriStream.streamTurn.mockImplementation(() => {
      controller.abort('USER_CANCELLED');
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject('USER_CANCELLED');
    });

    await execute(controller.signal);

    expect(events.map((e) => e.event)).toEqual(['end']);
  });
  describe('calls outside the run messages', () => {
    type Hooks = {
      onSummarizationCall: (message: AIMessage) => Promise<void>;
      onJobAnalysisUsage: (usage: unknown) => Promise<void>;
    };
    type AllHooks = Hooks & {
      onModelFallback: (from?: string, to?: string) => Promise<void>;
    };
    const hooks = async (): Promise<Hooks> => {
      await execute();
      return curriAgent.createAgent.mock.calls[0][0] as Hooks;
    };

    it('bills a summarization call once, with the task as run key', async () => {
      const { onSummarizationCall } = await hooks();

      await onSummarizationCall(new AIMessage({ id: 'sum-1', content: 's' }));

      expect(usageBilling.billUsage).toHaveBeenCalledTimes(1);
      expect(usageBilling.billUsage).toHaveBeenCalledWith(
        expect.objectContaining({
          usage: { model: 'claude-x', promptTokens: 50, completionTokens: 10 },
          callId: 'summary:sum-1',
          runKey: 'task-1',
          taskId: 'task-1',
          userId: 'user-1',
          sessionId: 'session-1',
        }),
      );
    });

    // The subscriber is closed once the run ends, so rows are sent mid-run
    const duringRun = async (use: (hooks: AllHooks) => Promise<void>) => {
      curriStream.streamTurn.mockImplementation(async () => {
        await use(curriAgent.createAgent.mock.calls[0][0] as AllHooks);
      });
      await execute();
    };

    it('saves and sends one system row for a summarization', async () => {
      await duringRun(({ onSummarizationCall }) =>
        onSummarizationCall(new AIMessage({ id: 'sum-1', content: 's' })),
      );

      const summarized = {
        content:
          "Earlier messages were summarized to keep the conversation within the model's context.",
        metadata: { type: 'context_summarized' },
      };
      expect(chatService.addMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          auth0_user_id: 'user-1',
          session_id: 'session-1',
          role: 'SYSTEM',
          ...summarized,
        }),
      );
      const sent = events.find((e) => e.event === 'message');
      expect(sent?.data).toMatchObject({
        role: 'SYSTEM',
        agent_type: null,
        ...summarized,
      });
    });

    it('still sends the row when saving it fails', async () => {
      chatService.addMessage.mockRejectedValue(new Error('db down'));

      await duringRun(({ onSummarizationCall }) =>
        onSummarizationCall(new AIMessage({ id: 'sum-1', content: 's' })),
      );

      expect(events.some((e) => e.event === 'message')).toBe(true);
      expect(logger.error).toHaveBeenCalled();
    });

    it('saves and sends a model_fallback row with display names', async () => {
      await duringRun(({ onModelFallback }) =>
        onModelFallback('sonnet-id', 'haiku-id'),
      );

      const expected = {
        role: 'SYSTEM',
        content:
          'Switched to Claude Haiku: Claude Sonnet is over its usage limit.',
        metadata: {
          type: 'model_fallback',
          from_model: 'Claude Sonnet',
          to_model: 'Claude Haiku',
        },
      };
      expect(chatService.addMessage).toHaveBeenCalledWith(
        expect.objectContaining(expected),
      );
      expect(events.find((e) => e.event === 'message')?.data).toMatchObject({
        ...expected,
        agent_type: null,
      });
    });

    it('falls back to the model ids when a model has no display name', async () => {
      await duringRun(({ onModelFallback }) => onModelFallback('a-id', 'b-id'));

      expect(chatService.addMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          content: 'Switched to b-id: a-id is over its usage limit.',
        }),
      );
    });

    it('bills a job analysis with usage once, under a unique key', async () => {
      const { onJobAnalysisUsage } = await hooks();
      const usage = {
        model: 'claude-x',
        promptTokens: 300,
        completionTokens: 40,
      };

      await onJobAnalysisUsage(usage);
      await onJobAnalysisUsage(usage);

      expect(usageBilling.billUsage).toHaveBeenCalledTimes(2);
      const [first, second] = usageBilling.billUsage.mock.calls.map(
        ([options]) => options as { usage: unknown; callId: string },
      );
      expect(first.usage).toBe(usage);
      expect(first.callId).toMatch(/^job-analysis:/);
      expect(first.callId).not.toBe(second.callId);
    });

    it('bills nothing for a cache hit, which never reports usage', async () => {
      await hooks();

      expect(usageBilling.billUsage).not.toHaveBeenCalled();
    });

    it('ends the run and tells the user when funds run out', async () => {
      usageBilling.billUsage.mockImplementation(
        (options: {
          onInsufficientFunds: (error: unknown, usage: unknown) => void;
        }) => {
          options.onInsufficientFunds(
            { getResponse: () => ({ details: { requiredCents: 3 } }) },
            {},
          );
          return Promise.resolve(0);
        },
      );
      let runSignal: AbortSignal | undefined;
      curriStream.streamTurn.mockImplementation(
        async (args: { signal: AbortSignal }) => {
          runSignal = args.signal;
          const { onSummarizationCall } = curriAgent.createAgent.mock
            .calls[0][0] as Hooks;
          await onSummarizationCall(
            new AIMessage({ id: 'sum-2', content: 's' }),
          );
        },
      );

      await execute();

      expect(runSignal?.aborted).toBe(true);
      expect(events.some((e) => e.event === 'error')).toBe(true);
    });
  });
});
