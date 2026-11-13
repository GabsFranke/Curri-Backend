import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { CurriRunService } from './curri-run.service';

type Handler = { handleLLMEnd: (output: unknown) => Promise<void> };

function finished(id: string) {
  return {
    generations: [[{ message: new AIMessage({ id, content: `reply ${id}` }) }]],
  };
}

describe('CurriRunService', () => {
  const agent = { getState: jest.fn(), invoke: jest.fn() };
  const curriAgent = { createAgent: jest.fn() };
  const llmProxy = { getChatModel: jest.fn() };
  const logger = { log: jest.fn(), error: jest.fn() };
  const checkpointer = { pruneThread: jest.fn() };
  const usageBilling = {
    billMessage: jest.fn(),
    billUsage: jest.fn(),
    extractUsage: jest.fn(),
  };
  let service: CurriRunService;

  beforeEach(() => {
    jest.clearAllMocks();
    curriAgent.createAgent.mockResolvedValue(agent);
    checkpointer.pruneThread.mockResolvedValue(undefined);
    llmProxy.getChatModel.mockReturnValue({ modelName: 'claude-x' });
    agent.getState.mockResolvedValue({ next: [] });
    usageBilling.extractUsage.mockImplementation(
      (_message: unknown, model?: string) => ({
        model,
        promptTokens: 10,
        completionTokens: 5,
      }),
    );
    usageBilling.billMessage.mockImplementation(
      (options: {
        billed: Set<string>;
        message: AIMessage;
        runKey: string;
      }) => {
        options.billed.add(
          `agent-call:${options.runKey}:${options.message.id}`,
        );
        return Promise.resolve(1);
      },
    );
    usageBilling.billUsage.mockImplementation(
      (options: { billed: Set<string>; runKey: string; callId: string }) => {
        options.billed.add(`agent-call:${options.runKey}:${options.callId}`);
        return Promise.resolve(1);
      },
    );
    service = new CurriRunService(
      curriAgent as never,
      usageBilling as never,
      llmProxy as never,
      logger as never,
      checkpointer as never,
    );
  });

  it('starts on thread run:<id> with the task, and returns the last reply', async () => {
    agent.invoke.mockImplementation(
      async (_input: unknown, config: { callbacks: Handler[] }) => {
        await config.callbacks[0].handleLLMEnd(finished('m1'));
        return {
          messages: [new HumanMessage('do it'), new AIMessage('all done')],
        };
      },
    );

    const result = await service.runCurri({
      userId: 'user-1',
      task: 'do it',
      runId: 'run-1',
      context: { cvId: 'cv-1' },
    });

    expect(curriAgent.createAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        sessionId: 'run:run-1',
        modelGroup: 'quality',
      }),
    );
    const [input, config] = agent.invoke.mock.calls[0] as [
      { messages: HumanMessage[] },
      Record<string, unknown>,
    ];
    expect(input.messages[0].content).toBe('do it');
    expect(config).toMatchObject({
      configurable: { thread_id: 'run:run-1' },
      context: { cvId: 'cv-1', userId: 'user-1', sessionId: 'run:run-1' },
    });
    expect(result.output).toBe('all done');
    expect(result.usage).toEqual([
      { model: 'claude-x', promptTokens: 10, completionTokens: 5 },
    ]);
  });

  it('bills each finished call with the run id, once', async () => {
    agent.invoke.mockImplementation(
      async (_input: unknown, config: { callbacks: Handler[] }) => {
        await config.callbacks[0].handleLLMEnd(finished('m1'));
        await config.callbacks[0].handleLLMEnd(finished('m1'));
        await config.callbacks[0].handleLLMEnd(finished('s1'));
        return { messages: [] };
      },
    );

    const result = await service.runCurri({
      userId: 'user-1',
      task: 't',
      runId: 'run-1',
    });

    expect(usageBilling.billMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        runKey: 'run-1',
        userId: 'user-1',
        fallbackModelName: 'claude-x',
      }),
    );
    expect(usageBilling.billMessage.mock.calls[0][0].taskId).toBeUndefined();
    // The same message id is billed once and listed once
    expect(result.usage).toHaveLength(2);
  });

  it('continues from the checkpoint when work is pending', async () => {
    agent.getState.mockResolvedValue({ next: ['model_request'] });
    agent.invoke.mockResolvedValue({ messages: [new AIMessage('finished')] });

    const result = await service.runCurri({
      userId: 'user-1',
      task: 'do it',
      runId: 'run-1',
    });

    expect(agent.getState).toHaveBeenCalledWith(
      expect.objectContaining({ configurable: { thread_id: 'run:run-1' } }),
    );
    expect(agent.invoke.mock.calls[0][0]).toBeNull();
    expect(result.output).toBe('finished');
  });

  it('passes the abort signal and lets its error through', async () => {
    const controller = new AbortController();
    agent.invoke.mockRejectedValue('USER_CANCELLED');

    await expect(
      service.runCurri({
        userId: 'user-1',
        task: 't',
        runId: 'run-1',
        signal: controller.signal,
      }),
    ).rejects.toBe('USER_CANCELLED');

    expect(agent.invoke.mock.calls[0][1].signal).toBe(controller.signal);
  });
  it('bills a summarization call once, through the invoke handler alone', async () => {
    agent.invoke.mockImplementation(
      async (_input: unknown, config: { callbacks: Handler[] }) => {
        // The summarization model's call, seen by the invoke-level handler
        await config.callbacks[0].handleLLMEnd(finished('sum-1'));
        return { messages: [] };
      },
    );

    const result = await service.runCurri({
      userId: 'user-1',
      task: 't',
      runId: 'run-1',
    });

    expect(
      (curriAgent.createAgent.mock.calls[0][0] as Record<string, unknown>)
        .onSummarizationCall,
    ).toBeUndefined();
    expect(usageBilling.billMessage).toHaveBeenCalledTimes(1);
    expect(result.usage).toHaveLength(1);
  });

  it('bills a job analysis with usage once, and nothing for a cache hit', async () => {
    const analysis = {
      model: 'claude-x',
      promptTokens: 300,
      completionTokens: 40,
    };
    agent.invoke.mockImplementation(async () => {
      const { onJobAnalysisUsage } = curriAgent.createAgent.mock
        .calls[0][0] as { onJobAnalysisUsage: (u: unknown) => Promise<void> };
      await onJobAnalysisUsage(analysis);
      // A cache hit never calls the hook
      return { messages: [] };
    });

    const result = await service.runCurri({
      userId: 'user-1',
      task: 't',
      runId: 'run-1',
    });

    expect(usageBilling.billUsage).toHaveBeenCalledTimes(1);
    expect(usageBilling.billUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        usage: analysis,
        runKey: 'run-1',
        callId: expect.stringMatching(/^job-analysis:/) as string,
      }),
    );
    expect(result.usage).toEqual([analysis]);
  });

  describe('pruning the thread when the run ends', () => {
    it('prunes the thread once after a run that finished', async () => {
      agent.invoke.mockResolvedValue({ messages: [new AIMessage('done')] });

      await service.runCurri({ userId: 'user-1', task: 't', runId: 'run-1' });

      expect(checkpointer.pruneThread).toHaveBeenCalledTimes(1);
      expect(checkpointer.pruneThread).toHaveBeenCalledWith('run:run-1');
    });

    it('prunes the thread once after a run that failed or was stopped, and still throws its error', async () => {
      agent.invoke.mockRejectedValue('USER_CANCELLED');

      await expect(
        service.runCurri({ userId: 'user-1', task: 't', runId: 'run-1' }),
      ).rejects.toBe('USER_CANCELLED');

      expect(checkpointer.pruneThread).toHaveBeenCalledTimes(1);
      expect(checkpointer.pruneThread).toHaveBeenCalledWith('run:run-1');
    });

    it('logs a pruning failure with the thread id and returns the result', async () => {
      agent.invoke.mockResolvedValue({ messages: [new AIMessage('done')] });
      checkpointer.pruneThread.mockRejectedValue(new Error('pool gone'));

      const result = await service.runCurri({
        userId: 'user-1',
        task: 't',
        runId: 'run-1',
      });
      await new Promise((resolve) => setImmediate(resolve));

      expect(result.output).toBe('done');
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('run:run-1'),
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('pool gone'),
      );
    });

    it('does not wait for the pruning to end the run', async () => {
      agent.invoke.mockResolvedValue({ messages: [new AIMessage('done')] });
      checkpointer.pruneThread.mockReturnValue(new Promise(() => undefined));

      const result = await service.runCurri({
        userId: 'user-1',
        task: 't',
        runId: 'run-1',
      });

      expect(result.output).toBe('done');
    });
  });
});
