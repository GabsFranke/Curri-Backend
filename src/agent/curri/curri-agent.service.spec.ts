import { MemorySaver } from '@langchain/langgraph';
import { fakeModel } from '@langchain/core/testing';
import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { StateBackend } from 'deepagents';
import { z } from 'zod';
import { CurriAgentService } from './curri-agent.service';
import { BillingCallbackHandler } from './billing/billing-callback-handler';

const ALWAYS_ON_TOOLS = [
  'get_user_profile',
  'get_about_me',
  'get_skills_summary',
  'get_profile_section',
  'list_profile_section_items',
  'get_section_item',
  'search_profile',
  'get_cv_by_id',
  'list_user_cvs',
  'get_job',
  'write_todo',
  'read_todo',
];

// Tools that come with skills and must not be bound until a skill is read
const SKILL_ONLY_TOOLS = [
  'create_cv_metadata',
  'search_profile_for_job',
  'create_template',
  'analyze_job',
];

describe('CurriAgentService', () => {
  const analyzeJobTool = tool(() => 'analysis', {
    name: 'analyze_job',
    description: 'Analyzes a job',
    schema: z.object({}),
  });
  const getJobTool = tool(() => 'job', {
    name: 'get_job',
    description: 'Reads a job',
    schema: z.object({}),
  });

  const build = (
    primary = fakeModel().respond(new AIMessage('Hello from Curri')),
    jobTool = getJobTool,
  ) => {
    const llmProxyService = {
      getChatModel: jest.fn().mockReturnValue(primary),
      getFallbackChatModel: jest.fn().mockReturnValue(null),
      getProviderName: jest.fn().mockReturnValue('bedrock'),
      getFallbackProvider: jest.fn().mockReturnValue(null),
      getModelMetadata: jest.fn().mockReturnValue(undefined),
      handleQuotaError: jest.fn(),
    };
    const resources = {
      templateBackend: jest.fn().mockReturnValue(new StateBackend()),
      uploadsBackend: jest.fn().mockReturnValue(new StateBackend()),
      analyzeJobTool: jest.fn().mockReturnValue(analyzeJobTool),
      getJobTool: jest.fn().mockReturnValue(jobTool),
    };
    const checkpointer = new MemorySaver();
    const service = new CurriAgentService(
      llmProxyService as never,
      { getCheckpointer: jest.fn().mockResolvedValue(checkpointer) } as never,
      resources as never,
      {} as never, // ProfileVersionService
      {} as never, // ProfileSemanticSearchService
      {} as never, // CvService
      {} as never, // TemplatesService
      {} as never, // ThumbnailDebounceService
      {} as never, // CvOperationQueueService
      {} as never, // TodoService
      { debug: jest.fn(), log: jest.fn(), warn: jest.fn() } as never,
    );
    return { service, primary, llmProxyService, resources };
  };

  const options = {
    userId: 'user-1',
    sessionId: 'session-1',
    taskId: 'task-1',
    modelGroup: 'quality' as const,
  };

  it('builds the agent and wires the per-run resources', async () => {
    const { service, llmProxyService, resources } = build();
    const emitUiAction = jest.fn();
    const onJobAnalysisUsage = jest.fn();

    const agent = await service.createAgent({
      ...options,
      provider: 'bedrock',
      emitUiAction,
      onJobAnalysisUsage,
    });

    expect(agent).toBeDefined();
    expect(llmProxyService.getChatModel).toHaveBeenCalledWith(
      'quality',
      'bedrock',
      { streaming: true },
    );
    expect(resources.templateBackend).toHaveBeenCalledWith({
      userId: 'user-1',
      emitUiAction,
    });
    expect(resources.uploadsBackend).toHaveBeenCalledWith({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    expect(resources.analyzeJobTool).toHaveBeenCalledWith({
      userId: 'user-1',
      onUsage: onJobAnalysisUsage,
    });
  });

  it('binds the always-on tools and leaves skill tools out, with general-purpose as the only subagent', async () => {
    const { service, primary } = build();
    const bindTools = jest.spyOn(primary, 'bindTools');
    const agent = await service.createAgent(options);

    await agent.invoke(
      { messages: [new HumanMessage('hi')] },
      {
        configurable: { thread_id: 'curri:session-1' },
        context: { userId: 'user-1', sessionId: 'session-1' },
      },
    );

    expect(primary.callCount).toBe(1);
    const boundTools = bindTools.mock.calls[0][0] as unknown as {
      name?: string;
      description?: string;
      function?: { name: string; description?: string };
    }[];
    const nameOf = (t: (typeof boundTools)[number]) =>
      t.name ?? t.function?.name;
    const bound = boundTools.map(nameOf);
    expect(bound).toEqual(expect.arrayContaining(ALWAYS_ON_TOOLS));
    expect(bound).toContain('task');
    for (const name of SKILL_ONLY_TOOLS) {
      expect(bound).not.toContain(name);
    }

    const taskTool = boundTools.find((t) => nameOf(t) === 'task');
    const description =
      taskTool?.description ?? taskTool?.function?.description ?? '';
    expect(description).toContain('general-purpose');
    expect(description).toContain('A copy of Curri');
    const subagentLines = description
      .split('\n')
      .filter((line) => /^- [\w-]+: /.test(line));
    expect(subagentLines).toHaveLength(1);
  });

  it('gives a started Curri every always-on tool but the todo tools', async () => {
    const primary = fakeModel()
      .respond(
        new AIMessage({
          content: '',
          tool_calls: [
            {
              id: 'call-task',
              name: 'task',
              args: { description: 'Say hi', subagent_type: 'general-purpose' },
              type: 'tool_call',
            },
          ],
        }),
      )
      .respond(new AIMessage('hi from the started Curri'))
      .respond(new AIMessage('It said hi.'));
    const { service } = build(primary);
    const bindTools = jest.spyOn(primary, 'bindTools');
    const agent = await service.createAgent(options);

    await agent.invoke(
      { messages: [new HumanMessage('start a Curri')] },
      {
        configurable: { thread_id: 'curri:session-3' },
        context: { userId: 'user-1', sessionId: 'session-3' },
      },
    );

    const nameSets = bindTools.mock.calls.map((call) =>
      (
        call[0] as unknown as { name?: string; function?: { name: string } }[]
      ).map((t) => t.name ?? t.function?.name),
    );
    const started = nameSets.find((names) => !names.includes('task'));
    expect(started).toBeDefined();
    expect(started).toEqual(
      expect.arrayContaining(['get_job', 'get_cv_by_id']),
    );
    expect(started).not.toContain('write_todo');
    expect(started).not.toContain('read_todo');
    expect(nameSets.find((names) => names.includes('task'))).toContain(
      'write_todo',
    );
  });

  it('sends the Curri prompt as the system message', async () => {
    const { service, primary } = build();
    const agent = await service.createAgent(options);

    await agent.invoke(
      { messages: [new HumanMessage('hi')] },
      {
        configurable: { thread_id: 'curri:session-2' },
        context: { userId: 'user-1', sessionId: 'session-2', cvId: 'cv-9' },
      },
    );

    const system = primary.calls[0].messages[0];
    expect(system.getType()).toBe('system');
    expect(system.text).toContain('You are Curri');
    expect(system.text).toContain('[WORKING CONTEXT]');
    expect(system.text).toContain('cv-9');
  });

  // A tool that throws must not end the turn: the model reads the error and goes on
  describe('tool failures', () => {
    const config = (signal?: AbortSignal) => ({
      configurable: { thread_id: 'curri:session-err' },
      context: { userId: 'user-1', sessionId: 'session-err' },
      signal,
    });
    const call = (id: string, name: string, args: object = {}) => ({
      id,
      name,
      args,
      type: 'tool_call' as const,
    });
    // get_job throws unless called with { ok: true }
    const throwing = (message: string, onCall?: () => void) =>
      tool(
        (args: { ok?: boolean }) => {
          if (args.ok) {
            return 'job';
          }
          onCall?.();
          throw new Error(message);
        },
        {
          name: 'get_job',
          description: 'Reads a job',
          schema: z.object({ ok: z.boolean().optional() }),
        },
      );
    const toolMessages = (messages: { getType(): string }[]) =>
      messages.filter((m): m is ToolMessage => m.getType() === 'tool');

    it('gives the model the error as an error tool result, and the run reaches its answer', async () => {
      const primary = fakeModel()
        .respond(
          new AIMessage({ content: '', tool_calls: [call('c1', 'get_job')] }),
        )
        .respond(new AIMessage('Sorry, I could not read the job'));
      const { service } = build(primary, throwing('Todo 1 already exists'));
      const agent = await service.createAgent(options);

      const out = await agent.invoke(
        { messages: [new HumanMessage('go')] },
        config(),
      );

      const [result] = toolMessages(out.messages);
      expect(result.content).toBe('Error: Todo 1 already exists');
      expect(result.status).toBe('error');
      expect(result.tool_call_id).toBe('c1');
      expect(out.messages.at(-1)?.text).toBe('Sorry, I could not read the job');
      expect(primary.calls[1].messages.at(-1)?.text).toBe(
        'Error: Todo 1 already exists',
      );
    });

    it('lets the parallel calls of the same step finish', async () => {
      const primary = fakeModel()
        .respond(
          new AIMessage({
            content: '',
            tool_calls: [
              call('c1', 'get_job'),
              call('c2', 'get_job', { ok: true }),
            ],
          }),
        )
        .respond(new AIMessage('done'));
      const { service } = build(primary, throwing('job failed'));
      const agent = await service.createAgent(options);
      const out = await agent.invoke(
        { messages: [new HumanMessage('go')] },
        config(),
      );

      const results = toolMessages(out.messages);
      expect(results.map((m) => m.tool_call_id).sort()).toEqual(['c1', 'c2']);
      expect(results.find((m) => m.tool_call_id === 'c1')?.status).toBe(
        'error',
      );
      expect(results.find((m) => m.tool_call_id === 'c2')?.content).toBe('job');
      expect(out.messages.at(-1)?.text).toBe('done');
    });

    it('comes back to Curri as an error tool result when a started Curri fails', async () => {
      const primary = fakeModel()
        .respond(
          new AIMessage({
            content: '',
            tool_calls: [
              call('t1', 'task', {
                description: 'Do the CV',
                subagent_type: 'general-purpose',
              }),
            ],
          }),
        )
        // The started Curri's model call fails; a 4xx is not retried
        .respond(Object.assign(new Error('model refused'), { status: 400 }))
        .respond(new AIMessage('The started Curri failed, I will do it'));
      const { service } = build(primary);
      const agent = await service.createAgent(options);

      const out = await agent.invoke(
        { messages: [new HumanMessage('go')] },
        config(),
      );

      const [result] = toolMessages(out.messages);
      expect(result.tool_call_id).toBe('t1');
      expect(result.status).toBe('error');
      expect(result.text).toContain('model refused');
      expect(out.messages.at(-1)?.text).toBe(
        'The started Curri failed, I will do it',
      );
    });

    it('still stops an aborted run', async () => {
      const controller = new AbortController();
      const primary = fakeModel()
        .respond(
          new AIMessage({ content: '', tool_calls: [call('c1', 'get_job')] }),
        )
        .respond(new AIMessage('never reached'));
      const { service } = build(
        primary,
        throwing('stopped by the user', () => controller.abort()),
      );
      const agent = await service.createAgent(options);

      await expect(
        agent.invoke(
          { messages: [new HumanMessage('go')] },
          config(controller.signal),
        ),
      ).rejects.toThrow();
      expect(primary.callCount).toBe(1);
    });
  });

  describe('tool images', () => {
    const imageHistory = () => [
      new HumanMessage('show me the preview'),
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'c1', name: 'read_file', args: {} }],
      }),
      new ToolMessage({
        content: [
          { type: 'image', mimeType: 'image/png', data: 'QUJD' },
        ] as never,
        tool_call_id: 'c1',
      }),
    ];
    const sentTo = async (supportsMedia: boolean | undefined) => {
      const primary = fakeModel().respond(new AIMessage('I see it'));
      Object.assign(primary, { model: 'some-model' });
      const { service, llmProxyService } = build(primary);
      llmProxyService.getModelMetadata.mockReturnValue({ supportsMedia });
      const agent = await service.createAgent(options);
      await agent.invoke(
        { messages: imageHistory() },
        {
          configurable: { thread_id: 'curri:session-img' },
          context: { userId: 'user-1', sessionId: 'session-img' },
        },
      );
      return JSON.stringify(primary.calls[0].messages.map((m) => m.content));
    };

    it('sends a tool image to the model as an image', async () => {
      const sent = await sentTo(undefined);

      expect(sent).toContain('data:image/png;base64,QUJD');
      expect(sent).not.toContain('"type":"image"');
    });

    it('sends a note instead when the model cannot view images', async () => {
      const sent = await sentTo(false);

      expect(sent).not.toContain('QUJD');
      expect(sent).toContain('cannot view images');
    });
  });

  // Each model call must be billed exactly once: the chat bills what reaches
  // run.messages plus onSummarizationCall; a headless run bills its callbacks.
  describe('summarization', () => {
    // A context of 100 tokens: Curri's prompt alone passes the 85% trigger,
    // and the history is longer than the 6 messages summarization keeps
    const history = () => [
      ...['one', 'two', 'three', 'four'].flatMap((n) => [
        new HumanMessage(`question ${n}`),
        new AIMessage(`answer ${n}`),
      ]),
      new HumanMessage('and now?'),
    ];
    const summarizing = () => {
      const primary = fakeModel()
        .respond(new AIMessage('SUMMARY TEXT'))
        .respond(new AIMessage('REPLY TEXT'));
      Object.assign(primary, { model: 'tiny-context-model' });
      const built = build(primary);
      built.llmProxyService.getModelMetadata.mockReturnValue({
        maxContextLength: 100,
      });
      return built;
    };
    const config = {
      configurable: { thread_id: 'curri:session-1' },
      context: { userId: 'user-1', sessionId: 'session-1' },
    };

    it('keeps the summary out of the chat stream and reports it to the hook once', async () => {
      const { service, primary } = summarizing();
      const onSummarizationCall = jest.fn().mockResolvedValue(undefined);
      const agent = await service.createAgent({
        ...options,
        onSummarizationCall,
      });

      const run = (await agent.streamEvents(
        { messages: history() },
        { ...config, version: 'v3' },
      )) as unknown as {
        messages: AsyncIterable<{ output: PromiseLike<AIMessage> }>;
        output: PromiseLike<unknown>;
      };
      const streamed: string[] = [];
      const reading = (async () => {
        for await (const message of run.messages) {
          streamed.push((await message.output).text);
        }
      })();
      await run.output;
      await reading;

      expect(primary.calls).toHaveLength(2);
      expect(streamed).toEqual(['REPLY TEXT']);
      expect(onSummarizationCall).toHaveBeenCalledTimes(1);
      expect((onSummarizationCall.mock.calls[0] as [AIMessage])[0].text).toBe(
        'SUMMARY TEXT',
      );
    });

    it('lets the callbacks of an invoke see every call once, the summary included', async () => {
      const { service } = summarizing();
      const agent = await service.createAgent(options);
      const seen: string[] = [];

      await agent.invoke(
        { messages: history() },
        {
          ...config,
          callbacks: [
            new BillingCallbackHandler((message) => {
              seen.push(message.text);
              return Promise.resolve();
            }),
          ],
        },
      );

      expect(seen).toEqual(['SUMMARY TEXT', 'REPLY TEXT']);
    });
  });
  describe('thinking', () => {
    const SONNET = 'us.anthropic.claude-sonnet-5-5';
    const sonnet = () => {
      const primary = fakeModel().respond(new AIMessage('Hello'));
      Object.assign(primary, { model: SONNET });
      return build(primary);
    };

    it('builds the model with the fields of the level sent', async () => {
      const { service, llmProxyService } = sonnet();

      await service.createAgent({ ...options, thinkingLevel: 'low' });

      expect(llmProxyService.getChatModel).toHaveBeenLastCalledWith(
        'quality',
        undefined,
        {
          streaming: true,
          additionalModelRequestFields: {
            thinking: { type: 'adaptive', display: 'summarized' },
            output_config: { effort: 'low' },
          },
        },
      );
    });

    it('uses the default level when none is sent', async () => {
      const { service, llmProxyService } = sonnet();

      await service.createAgent(options);

      expect(llmProxyService.getChatModel).toHaveBeenLastCalledWith(
        'quality',
        undefined,
        expect.objectContaining({
          additionalModelRequestFields: expect.objectContaining({
            output_config: { effort: 'high' },
          }),
        }),
      );
    });

    it('leaves a model with no thinking control and the fallback model alone', async () => {
      const { service, llmProxyService } = build();

      await service.createAgent({ ...options, thinkingLevel: 'low' });

      expect(llmProxyService.getChatModel).toHaveBeenCalledTimes(1);
      expect(llmProxyService.getFallbackChatModel).toHaveBeenCalledWith(
        'quality',
        { streaming: true },
      );
    });
  });

  describe('output limit', () => {
    const SONNET = 'us.anthropic.claude-sonnet-5-5';
    const withModel = (id: string) => {
      const primary = fakeModel().respond(new AIMessage('Hello'));
      Object.assign(primary, { model: id });
      return build(primary);
    };

    it('asks a Bedrock model for its whole limit and keeps the thinking fields', async () => {
      const { service, llmProxyService } = withModel(SONNET);
      llmProxyService.getModelMetadata.mockReturnValue({
        maxOutputTokens: 128000,
      });

      await service.createAgent(options);

      expect(llmProxyService.getChatModel).toHaveBeenLastCalledWith(
        'quality',
        undefined,
        {
          streaming: true,
          maxTokens: 128000,
          additionalModelRequestFields: expect.any(Object),
        },
      );
    });

    it('asks a Bedrock model with no thinking control for its whole limit', async () => {
      const { service, llmProxyService } = withModel('some-bedrock-model');
      llmProxyService.getModelMetadata.mockReturnValue({
        maxOutputTokens: 128000,
      });

      await service.createAgent(options);

      expect(llmProxyService.getChatModel).toHaveBeenLastCalledWith(
        'quality',
        undefined,
        { streaming: true, maxTokens: 128000 },
      );
    });

    it('sets no limit on a model of another provider', async () => {
      const { service, llmProxyService } = withModel('some-openai-model');
      llmProxyService.getProviderName.mockReturnValue('openai');
      llmProxyService.getModelMetadata.mockReturnValue({
        maxOutputTokens: 128000,
      });

      await service.createAgent(options);

      expect(llmProxyService.getChatModel).toHaveBeenCalledTimes(1);
      expect(llmProxyService.getChatModel).toHaveBeenCalledWith(
        'quality',
        undefined,
        { streaming: true },
      );
    });

    it('asks a Bedrock fallback for its whole limit', async () => {
      const { service, llmProxyService } = build();
      const fallback = Object.assign(fakeModel(), { model: 'fallback-id' });
      llmProxyService.getFallbackProvider.mockReturnValue('bedrock-glm');
      llmProxyService.getFallbackChatModel.mockReturnValue(fallback);
      llmProxyService.getModelMetadata.mockImplementation((id: string) =>
        id === 'fallback-id' ? { maxOutputTokens: 16384 } : undefined,
      );

      await service.createAgent(options);

      expect(llmProxyService.getFallbackChatModel).toHaveBeenLastCalledWith(
        'quality',
        { streaming: true, maxTokens: 16384 },
      );
    });

    it('leaves a fallback of another provider alone', async () => {
      const { service, llmProxyService } = build();
      const fallback = Object.assign(fakeModel(), { model: 'fallback-id' });
      llmProxyService.getFallbackProvider.mockReturnValue('gemini');
      llmProxyService.getFallbackChatModel.mockReturnValue(fallback);
      llmProxyService.getModelMetadata.mockReturnValue({
        maxOutputTokens: 16384,
      });

      await service.createAgent(options);

      expect(llmProxyService.getFallbackChatModel).toHaveBeenCalledTimes(1);
      expect(llmProxyService.getFallbackChatModel).toHaveBeenCalledWith(
        'quality',
        { streaming: true },
      );
    });

    it('builds with no fallback at all', async () => {
      const { service, llmProxyService } = build();
      llmProxyService.getFallbackProvider.mockReturnValue('bedrock-glm');
      llmProxyService.getFallbackChatModel.mockReturnValue(null);

      await expect(service.createAgent(options)).resolves.toBeDefined();
      expect(llmProxyService.getFallbackChatModel).toHaveBeenCalledTimes(1);
    });
  });

  describe('model fallback notice', () => {
    const config = {
      configurable: { thread_id: 'curri:session-1' },
      context: { userId: 'user-1', sessionId: 'session-1' },
    };
    const throttled = () =>
      Object.assign(new Error('Too many requests'), {
        name: 'ThrottlingException',
      });

    it('reports a switch to the fallback model once', async () => {
      // Throttled on the first call and on its 3 retries
      const primary = fakeModel()
        .respond(throttled())
        .respond(throttled())
        .respond(throttled())
        .respond(throttled());
      Object.assign(primary, { model: 'primary-id' });
      const fallback = fakeModel().respond(new AIMessage('From fallback'));
      Object.assign(fallback, { model: 'fallback-id' });
      const { service, llmProxyService } = build(primary);
      llmProxyService.getFallbackChatModel.mockReturnValue(fallback);
      llmProxyService.handleQuotaError.mockReturnValue({
        shouldFallback: true,
        fallbackProvider: 'gemini',
      });
      const onModelFallback = jest.fn().mockResolvedValue(undefined);
      const agent = await service.createAgent({ ...options, onModelFallback });

      // Real waits between the fake ones: the run also does real file reads
      const realSetTimeout = setTimeout;
      jest.useFakeTimers();
      try {
        let settled = false;
        const run = agent
          .invoke({ messages: [new HumanMessage('hi')] }, config)
          .finally(() => (settled = true));
        // The retries wait 15 s, 30 s and 45 s
        for (let i = 0; i < 300 && !settled; i++) {
          await jest.advanceTimersByTimeAsync(5_000);
          await new Promise((resolve) => realSetTimeout(resolve, 10));
        }
        await run;
      } finally {
        jest.useRealTimers();
      }

      expect(primary.callCount).toBe(4);
      expect(fallback.callCount).toBe(1);
      expect(onModelFallback).toHaveBeenCalledTimes(1);
      expect(onModelFallback).toHaveBeenCalledWith('primary-id', 'fallback-id');
    });

    it('stamps the name of the fallback model on the reply it streams', async () => {
      const primary = fakeModel()
        .respond(throttled())
        .respond(throttled())
        .respond(throttled())
        .respond(throttled());
      Object.assign(primary, { model: 'primary-id' });
      const fallback = fakeModel().respond(new AIMessage('From fallback'));
      // Like a Bedrock model, the tools are bound onto the model itself
      Object.assign(fallback, {
        model: 'fallback-id',
        bindTools: () => fallback.withConfig({}),
      });
      const { service, llmProxyService } = build(primary);
      llmProxyService.getFallbackChatModel.mockReturnValue(fallback);
      llmProxyService.handleQuotaError.mockReturnValue({
        shouldFallback: true,
        fallbackProvider: 'gemini',
      });
      const agent = await service.createAgent(options);
      const realSetTimeout = setTimeout;
      jest.useFakeTimers();
      const metas: unknown[] = [];
      try {
        const run = (await agent.streamEvents(
          { messages: [new HumanMessage('hi')] },
          { ...config, version: 'v3' },
        )) as unknown as {
          messages: AsyncIterable<{ output: PromiseLike<AIMessage> }>;
          output: PromiseLike<unknown>;
        };
        let settled = false;
        const reading = (async () => {
          for await (const message of run.messages) {
            const out = await message.output;
            metas.push(out.response_metadata);
          }
        })().finally(() => (settled = true));
        for (let i = 0; i < 300 && !settled; i++) {
          await jest.advanceTimersByTimeAsync(5_000);
          await new Promise((resolve) => realSetTimeout(resolve, 10));
        }
        await reading;
      } finally {
        jest.useRealTimers();
      }
      expect(metas).toEqual([
        expect.objectContaining({ model_name: 'fallback-id' }),
      ]);
    });

    it('reports nothing when the primary model answers', async () => {
      const primary = fakeModel().respond(new AIMessage('Hello'));
      const fallback = fakeModel().respond(new AIMessage('Unused'));
      const { service, llmProxyService } = build(primary);
      llmProxyService.getFallbackChatModel.mockReturnValue(fallback);
      const onModelFallback = jest.fn();
      const agent = await service.createAgent({ ...options, onModelFallback });

      await agent.invoke({ messages: [new HumanMessage('hi')] }, config);

      expect(onModelFallback).not.toHaveBeenCalled();
    });
  });
});
