import { ReplaySubject } from 'rxjs';
import { AIMessage, ToolMessage } from '@langchain/core/messages';
import { Decimal } from '@prisma/client/runtime/client';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { MessageFactoryService } from '../../agent-streaming/services/message-factory.service';
import { AgentUsageBillingService } from '../billing/agent-usage-billing';
import {
  CurriStreamService,
  type CurriMessageStream,
  type CurriScopeStream,
  type CurriSubagentStream,
  type CurriToolCallStream,
  type CurriTurnState,
} from './curri-stream.service';
import { toPreviewImages } from './preview-images.util';

jest.mock('./preview-images.util', () => ({
  ...jest.requireActual<object>('./preview-images.util'),
  toPreviewImages: jest.fn(),
}));

async function* from<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) {
    yield item;
  }
}

function modelCall(
  id: string,
  deltas: string[],
  extra: {
    tool_calls?: Array<{
      id: string;
      name: string;
      args: Record<string, unknown>;
    }>;
    /** Streamed reasoning deltas; none means the call streams no reasoning. */
    reasoning?: string[];
    /** The reasoning block of the finished message. */
    block?: string;
    /** Raw stream events; none means the stream offers no raw events. */
    events?: unknown[];
  } = {},
): CurriMessageStream {
  const { reasoning, block = 'thinking', events, ...messageFields } = extra;
  const message = new AIMessage({
    id,
    content: [
      { type: 'reasoning', reasoning: block },
      { type: 'text', text: deltas.join('') },
    ] as never,
    // LangChain sets a finish reason on every completed stream
    response_metadata: { finish_reason: 'stop' },
    ...messageFields,
  });
  return {
    text: from(deltas),
    reasoning: reasoning ? from(reasoning) : undefined,
    output: Promise.resolve(message),
    ...(events && { [Symbol.asyncIterator]: () => from(events) }),
  };
}

function blockStart(index: number, id: string, name: string) {
  return {
    event: 'content-block-start',
    index,
    content: { type: 'tool_call_chunk', id, name, args: '' },
  };
}

function blockDelta(index: number, args: string) {
  return {
    event: 'content-block-delta',
    index,
    delta: { type: 'tool-call-delta', args },
  };
}

/** What Bedrock sends where other providers send a content-block-finish. */
function bedrockStop(index: number) {
  return {
    event: 'provider',
    provider: 'bedrock-converse',
    name: 'stream_event',
    payload: { contentBlockStop: { contentBlockIndex: index } },
  };
}

function blockFinish(
  index: number,
  type: 'tool_call' | 'invalid_tool_call',
  id: string,
  name: string,
  args: unknown,
) {
  return {
    event: 'content-block-finish',
    index,
    content: { type, id, name, args },
  };
}

function toolCall(
  callId: string,
  name: string,
  input: unknown,
  output: unknown,
): CurriToolCallStream {
  return { callId, name, input, output: Promise.resolve(output) };
}

describe('CurriStreamService', () => {
  const chatService = { addMessage: jest.fn() };
  const taskManagementService = { getTask: jest.fn() };
  const logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const usageBilling = {
    billMessage: jest.fn(),
    extractUsage: jest.fn(),
  };
  let service: CurriStreamService;
  let subscriber: ReplaySubject<string>;
  let events: Array<{ event: string; data: Record<string, unknown> }>;
  let touched: Set<string>;
  let state: CurriTurnState;

  const turn = (
    run: CurriScopeStream,
    extra: Record<string, unknown> = {},
    signal: AbortSignal = new AbortController().signal,
  ) =>
    service.streamTurn({
      run,
      subscriber,
      signal,
      userId: 'user-1',
      sessionId: 'session-1',
      taskId: 'task-1',
      modelName: 'claude-x',
      startTime: Date.now(),
      touchedCvIds: touched,
      state,
      ...extra,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    chatService.addMessage.mockResolvedValue({ success: true });
    usageBilling.billMessage.mockResolvedValue(1);
    usageBilling.extractUsage.mockReturnValue(undefined);
    service = new CurriStreamService(
      chatService as never,
      new MessageFactoryService(),
      usageBilling as unknown as AgentUsageBillingService,
      taskManagementService as never,
      logger as never,
    );
    subscriber = new ReplaySubject<string>();
    events = [];
    subscriber.subscribe((raw) =>
      events.push(JSON.parse(raw) as (typeof events)[number]),
    );
    touched = new Set();
    state = { credits: 0, contextAdded: false };
  });

  it('streams a turn with one tool call and one started Curri', async () => {
    const task = toolCall(
      'call-task',
      'task',
      { description: 'tailor', subagent_type: 'general-purpose' },
      'report',
    );
    const read = toolCall(
      'call-skill',
      'read_file',
      { file_path: '/skills/cv/SKILL.md' },
      'rules',
    );
    const write = toolCall(
      'call-1',
      'update_summary',
      { user_facing_msg: 'Shortening the summary' },
      JSON.stringify({
        summary: 'Summary updated',
        shared_artifacts: { cvId: 'cv-7' },
      }),
    );
    const subTool = toolCall('call-sub', 'get_cv_by_id', { id: 'cv-1' }, '{}');
    const run: CurriScopeStream = {
      messages: from([
        modelCall('m1', ['Let me ', 'look.'], {
          tool_calls: [
            { id: 'call-skill', name: 'read_file', args: {} },
            { id: 'call-1', name: 'update_summary', args: {} },
            { id: 'call-task', name: 'task', args: {} },
          ],
        }),
        modelCall('m2', ['Done.']),
      ]),
      toolCalls: from([read, write, task]),
      subagents: from([
        {
          name: 'general-purpose',
          messages: from([modelCall('s1', ['my report'])]),
          toolCalls: from([subTool]),
        },
      ]),
    };

    await turn(run);

    expect(events.map((e) => e.event)).toEqual(
      expect.arrayContaining(['token', 'message']),
    );
    expect(
      events.filter((e) => e.event === 'token').map((e) => e.data.text),
    ).toEqual(['Let me ', 'look.', 'Done.']);

    const rows = events
      .filter((e) => e.event === 'message')
      .map((e) => `${String(e.data.role)}:${String(e.data.agentName)}`);
    // The started Curri's text is not shown
    // Curri's text is saved before the tool calls of the same model call
    expect(rows.filter((r) => r.endsWith(':curri'))[0]).toBe('AGENT:curri');
    expect(rows.filter((r) => r === 'AGENT:curri')).toHaveLength(2);
    expect(rows.filter((r) => r.startsWith('AGENT:general'))).toHaveLength(0);
    expect(rows).toContain('TOOL_CALL:general-purpose');
    expect(rows.filter((r) => r.startsWith('TOOL_CALL'))).toHaveLength(4);
    expect(rows.filter((r) => r.startsWith('TOOL_RESULT'))).toHaveLength(4);

    const saved = chatService.addMessage.mock.calls.map(
      ([row]) => row as { role: string; content: string },
    );
    expect(saved).toHaveLength(10);
    expect(saved.find((r) => r.role === 'AGENT')?.content).toBe('Let me look.');
    expect(touched).toEqual(new Set(['cv-7']));
    // One bill per finished model call, started Curri included
    expect(usageBilling.billMessage).toHaveBeenCalledTimes(3);
    expect(usageBilling.billMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        runKey: 'task-1',
        agentType: 'general-purpose',
      }),
    );
    expect(state.credits).toBe(3);
  });

  it('puts the tool result summary in the TOOL_RESULT row', async () => {
    const run: CurriScopeStream = {
      messages: from([]),
      toolCalls: from([
        toolCall(
          'c1',
          'update_summary',
          {},
          JSON.stringify({ summary: 'Summary updated', other: 1 }),
        ),
      ]),
    };

    await turn(run);

    const result = chatService.addMessage.mock.calls
      .map(
        ([row]) => row as { role: string; metadata: Record<string, unknown> },
      )
      .find((row) => row.role === 'TOOL_RESULT');
    expect(result?.metadata).toMatchObject({
      tool_name: 'update_summary',
      tool_output: 'Summary updated',
      tool_call_id: 'c1',
    });
  });

  it('records a failed tool as a result row', async () => {
    const failing: CurriToolCallStream = {
      callId: 'c1',
      name: 'update_summary',
      input: {},
      output: Promise.reject(new Error('boom')),
    };

    await turn({ messages: from([]), toolCalls: from([failing]) });

    const result = chatService.addMessage.mock.calls
      .map(
        ([row]) => row as { role: string; metadata: Record<string, unknown> },
      )
      .find((row) => row.role === 'TOOL_RESULT');
    expect(result?.metadata.tool_output).toBe('boom');
  });

  it('adds the context metadata to the first AGENT or TOOL_CALL row only', async () => {
    const run: CurriScopeStream = {
      messages: from([
        modelCall('m1', ['one'], {
          tool_calls: [{ id: 'c1', name: 'update_summary', args: {} }],
        }),
        modelCall('m2', ['two']),
      ]),
      toolCalls: from([toolCall('c1', 'update_summary', {}, 'ok')]),
    };

    await turn(run, {
      contextChanged: true,
      currentContext: { cvId: 'cv-1' },
      previousContext: null,
    });

    const withContext = chatService.addMessage.mock.calls
      .map(
        ([row]) => row as { role: string; metadata: Record<string, unknown> },
      )
      .filter((row) => row.metadata.contextChangeEvent === true);
    expect(withContext).toHaveLength(1);
    expect(withContext[0].role).toBe('AGENT');
    expect(state.contextAdded).toBe(true);
  });

  it('keeps context off the rows when the session already has it', async () => {
    state.contextAdded = true;

    await turn(
      { messages: from([modelCall('m1', ['hi'])]), toolCalls: from([]) },
      { contextChanged: true, currentContext: { cvId: 'cv-1' } },
    );

    const [row] = chatService.addMessage.mock.calls[0] as [
      { metadata: Record<string, unknown> },
    ];
    expect(row.metadata.contextChangeEvent).toBeUndefined();
  });

  it('saves no AGENT row for a call with reasoning and no text', async () => {
    const empty = new AIMessage({
      id: 'm1',
      content: [{ type: 'reasoning', reasoning: 'only thinking' }] as never,
      response_metadata: { finish_reason: 'stop' },
    });

    await turn({
      messages: from([{ text: from([]), output: Promise.resolve(empty) }]),
      toolCalls: from([]),
    });

    expect(chatService.addMessage).not.toHaveBeenCalled();
    expect(usageBilling.billMessage).toHaveBeenCalledTimes(1);
  });

  it('sends the insufficient funds error, aborts the task, keeps the reply and counts what was charged', async () => {
    const abort = jest.fn();
    taskManagementService.getTask.mockReturnValue({
      abortController: { abort },
    });
    usageBilling.billMessage.mockImplementation(
      (options: { onInsufficientFunds: (e: unknown, u: unknown) => void }) => {
        options.onInsufficientFunds(new InsufficientFundsException(5, 1), {
          model: 'claude-x',
          promptTokens: 10,
          completionTokens: 5,
        });
        // Billing took what was left of the balance
        return Promise.resolve(1);
      },
    );

    await turn({
      messages: from([modelCall('m1', ['hi'])]),
      toolCalls: from([]),
    });

    const error = events.find((e) => e.event === 'error');
    expect(error?.data).toMatchObject({
      error: 'InsufficientFunds',
      details: { requiredCents: 5, availableCents: 1, shortfallCents: 4 },
      context: { taskId: 'task-1', model: 'claude-x', tokensAttempted: 15 },
    });
    expect(abort).toHaveBeenCalledWith('INSUFFICIENT_FUNDS');
    // The call was streamed already, so its reply is saved
    expect(
      chatService.addMessage.mock.calls
        .map(([row]) => row as { role: string; content: string })
        .find((r) => r.role === 'AGENT')?.content,
    ).toBe('hi');
    expect(state.credits).toBe(1);
  });

  it('ends with the abort reason when a call never finishes', async () => {
    const controller = new AbortController();
    const hanging: CurriMessageStream = {
      text: from([]),
      output: new Promise<AIMessage>(() => undefined),
    };
    const pending = turn(
      { messages: from([hanging]), toolCalls: from([]) },
      {},
      controller.signal,
    );

    controller.abort('USER_CANCELLED');

    await expect(pending).rejects.toBe('USER_CANCELLED');
    expect(usageBilling.billMessage).not.toHaveBeenCalled();
  });

  it('does not wait on a call that failed mid-stream, and saves no reply for it', async () => {
    // LangGraph closes a failed call's stream only when the run ends, with
    // the partial text and no finish reason or usage
    let endRun!: () => void;
    const runEnded = new Promise<void>((resolve) => (endRun = resolve));
    async function* deadText(): AsyncGenerator<string> {
      yield 'PARTIAL ';
      await runEnded;
    }
    const dead: CurriMessageStream = {
      text: deadText(),
      output: runEnded.then(
        () => new AIMessage({ id: 'm-dead', content: 'PARTIAL ' }),
      ),
    };
    const pending = turn({
      messages: from([dead, modelCall('m-retry', ['Hello ', 'there'])]),
      toolCalls: from([]),
    });

    // The retry's reply is saved while the failed call's stream is still open
    for (
      let i = 0;
      i < 50 && chatService.addMessage.mock.calls.length === 0;
      i++
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const savedBeforeRunEnd = chatService.addMessage.mock.calls.length;
    endRun();
    await pending;

    expect(savedBeforeRunEnd).toBe(1);
    const rows = chatService.addMessage.mock.calls.map(
      ([row]) => (row as { content: string }).content,
    );
    expect(rows).toEqual(['Hello there']);
    expect(usageBilling.billMessage).toHaveBeenCalledTimes(2);
  });

  it('rethrows a billing failure', async () => {
    usageBilling.billMessage.mockRejectedValue(new Error('db down'));

    await expect(
      turn({ messages: from([modelCall('m1', ['hi'])]), toolCalls: from([]) }),
    ).rejects.toThrow('db down');
  });

  it('costs are cumulative on rows', async () => {
    usageBilling.billMessage.mockResolvedValue(new Decimal(2).toNumber());

    await turn({
      messages: from([modelCall('m1', ['hi'])]),
      toolCalls: from([]),
    });

    const [row] = chatService.addMessage.mock.calls[0] as [
      { credits_used: Decimal },
    ];
    expect(row.credits_used.toNumber()).toBe(2);
  });

  describe('rows of the redesigned chat', () => {
    interface SavedRow {
      role: string;
      content: string;
      agent_type: string;
      metadata: Record<string, unknown>;
    }
    const saved = () =>
      chatService.addMessage.mock.calls.map(([row]) => row as SavedRow);
    const byRole = (role: string) => saved().filter((r) => r.role === role);
    const reasoningEvents = () =>
      events.filter((e) => e.event === 'reasoning').map((e) => e.data);

    const toolMessage = (content: unknown, status?: 'error') =>
      new ToolMessage({
        content: content as never,
        tool_call_id: 'x',
        status,
      });
    const serialized = (content: string) => ({
      lc: 1,
      type: 'constructor',
      id: ['langchain_core', 'messages', 'ToolMessage'],
      kwargs: { content, tool_call_id: 'x' },
    });

    describe('reasoning', () => {
      it('sends the deltas of Curri, and not those of a started Curri', async () => {
        const run: CurriScopeStream = {
          messages: from([
            modelCall('m1', ['hi'], { reasoning: ['Let me ', 'think.'] }),
          ]),
          toolCalls: from([]),
          subagents: from([
            {
              name: 'general-purpose',
              messages: from([
                modelCall('s1', ['report'], { reasoning: ['secret'] }),
              ]),
              toolCalls: from([]),
            },
          ]),
        };

        await turn(run);

        expect(reasoningEvents()).toEqual([
          { text: 'Let me ' },
          { text: 'think.' },
        ]);
      });

      it('puts the reasoning on the text row of the call', async () => {
        await turn({
          messages: from([
            modelCall('m1', ['Hello'], {
              reasoning: ['a', 'b'],
              tool_calls: [{ id: 'c1', name: 'update_summary', args: {} }],
            }),
          ]),
          toolCalls: from([toolCall('c1', 'update_summary', {}, 'ok')]),
        });

        const [agent] = byRole('AGENT');
        expect(agent.metadata).toMatchObject({
          reasoning: 'ab',
          reasoning_seconds: 1,
        });
        // The tool rows of that call do not repeat it
        expect(byRole('TOOL_CALL')[0].metadata.reasoning).toBeUndefined();
      });

      it('puts the reasoning on the first tool row when the call wrote no text', async () => {
        await turn({
          messages: from([
            modelCall('m1', [], {
              reasoning: ['plan'],
              tool_calls: [
                { id: 'c1', name: 'update_summary', args: {} },
                { id: 'c2', name: 'update_summary', args: {} },
              ],
            }),
          ]),
          toolCalls: from([
            toolCall('c1', 'update_summary', {}, 'ok'),
            toolCall('c2', 'update_summary', {}, 'ok'),
          ]),
        });

        expect(byRole('AGENT')).toHaveLength(0);
        const withReasoning = byRole('TOOL_CALL').filter(
          (r) => r.metadata.reasoning === 'plan',
        );
        expect(withReasoning).toHaveLength(1);
        expect(withReasoning[0].metadata.reasoning_seconds).toBeGreaterThan(0);
        expect(byRole('TOOL_RESULT')[0].metadata.reasoning).toBeUndefined();
      });

      it('falls back to the reasoning blocks of the finished message', async () => {
        await turn({
          messages: from([
            modelCall('m1', ['hi'], { block: 'from the block' }),
          ]),
          toolCalls: from([]),
        });

        expect(byRole('AGENT')[0].metadata).toMatchObject({
          reasoning: 'from the block',
          reasoning_seconds: 1,
        });
      });

      it('attaches nothing when the reasoning is empty', async () => {
        await turn({
          messages: from([
            modelCall('m1', ['hi'], { block: '', reasoning: [''] }),
          ]),
          toolCalls: from([]),
        });

        expect(byRole('AGENT')[0].metadata).not.toHaveProperty('reasoning');
        expect(byRole('AGENT')[0].metadata).not.toHaveProperty(
          'reasoning_seconds',
        );
      });

      it('saves the reasoning of a started Curri on its first tool row', async () => {
        const subagent: CurriSubagentStream = {
          name: 'general-purpose',
          cause: { tool_call_id: 'call-task' },
          messages: from([
            modelCall('s1', [], {
              reasoning: ['sub plan'],
              tool_calls: [{ id: 'sc1', name: 'get_cv_by_id', args: {} }],
            }),
          ]),
          toolCalls: from([toolCall('sc1', 'get_cv_by_id', {}, '{}')]),
        };

        await turn({
          messages: from([]),
          toolCalls: from([]),
          subagents: from([subagent]),
        });

        const [row] = byRole('TOOL_CALL');
        expect(row.metadata).toMatchObject({
          reasoning: 'sub plan',
          parent_tool_call_id: 'call-task',
        });
        expect(reasoningEvents()).toEqual([]);
      });
    });

    describe('started Curris', () => {
      const subagentRun = (
        cause: CurriSubagentStream['cause'],
        task: CurriToolCallStream[],
      ): CurriScopeStream => ({
        messages: from([]),
        toolCalls: from(task),
        // The task calls are running by the time their Curri starts
        subagents: (async function* () {
          await new Promise((resolve) => setTimeout(resolve, 5));
          yield {
            name: 'general-purpose',
            cause,
            messages: from([
              modelCall('s1', ['report'], {
                tool_calls: [{ id: 'sc1', name: 'get_cv_by_id', args: {} }],
              }),
            ]),
            toolCalls: from([toolCall('sc1', 'get_cv_by_id', {}, '{}')]),
          };
        })(),
      });
      const delayed = (callId: string): CurriToolCallStream => ({
        callId,
        name: 'task',
        input: {},
        output: new Promise<string>((resolve) =>
          setTimeout(() => resolve('done'), 20),
        ),
      });

      it('marks every row with the task call that started it', async () => {
        await turn(
          subagentRun({ tool_call_id: 'call-task' }, [
            toolCall('call-task', 'task', {}, 'done'),
          ]),
        );

        const own = saved().filter((r) => r.agent_type === 'general-purpose');
        expect(own).toHaveLength(2);
        for (const row of own) {
          expect(row.metadata.parent_tool_call_id).toBe('call-task');
        }
        // The task call itself belongs to Curri
        const task = saved().find((r) => r.metadata.tool_name === 'task');
        expect(task?.metadata).not.toHaveProperty('parent_tool_call_id');
      });

      it('falls back to the only task call still running', async () => {
        await turn(subagentRun(undefined, [delayed('call-task')]));

        const own = saved().filter((r) => r.agent_type === 'general-purpose');
        expect(own.map((r) => r.metadata.parent_tool_call_id)).toEqual([
          'call-task',
          'call-task',
        ]);
      });

      it('leaves the id out when several tasks run and the cause is missing', async () => {
        await turn(subagentRun(undefined, [delayed('t1'), delayed('t2')]));

        const own = saved().filter((r) => r.agent_type === 'general-purpose');
        expect(own).toHaveLength(2);
        for (const row of own) {
          expect(row.metadata).not.toHaveProperty('parent_tool_call_id');
        }
      });

      it('saves the report of the task call, not the serialized Command', async () => {
        const commandOf = (message: unknown) => ({
          lg_name: 'Command',
          update: { messages: [message] },
        });
        await turn({
          messages: from([]),
          toolCalls: from([
            toolCall('t1', 'task', {}, commandOf(serialized('report one'))),
            toolCall('t2', 'task', {}, commandOf(toolMessage('report two'))),
          ]),
        });

        const outputs = byRole('TOOL_RESULT').map(
          (r) => r.metadata.tool_output,
        );
        expect(outputs).toEqual(['report one', 'report two']);
      });
    });

    describe('skill reads', () => {
      it('keeps a light row pair with the skill folder', async () => {
        await turn({
          messages: from([]),
          toolCalls: from([
            toolCall(
              's1',
              'read_file',
              { file_path: '/skills/template-design/SKILL.md' },
              'SKILL TEXT',
            ),
            toolCall('s2', 'ls', { path: '/skills' }, 'a\nb'),
            toolCall('s3', 'read_file', { file_path: '/cv/1' }, 'real'),
          ]),
        });

        const calls = byRole('TOOL_CALL');
        const metadataOf = (id: string) =>
          calls.find((r) => r.metadata.tool_call_id === id)?.metadata;
        expect(metadataOf('s1')).toMatchObject({ skill: 'template-design' });
        expect(metadataOf('s2')).not.toHaveProperty('skill');
        expect(metadataOf('s3')).not.toHaveProperty('skill');
        const results = byRole('TOOL_RESULT');
        expect(results.map((r) => r.metadata.tool_output)).toEqual([
          '',
          '',
          'real',
        ]);
        expect(results[0].metadata.status).toBe('ok');
      });
    });

    describe('status', () => {
      const rejection =
        'Global CSS validation failed.\n\nErrors:\n1. Hard-coded color\n\nFix these issues and try again.';

      const statusOf = async (
        name: string,
        output: unknown,
      ): Promise<unknown> => {
        chatService.addMessage.mockClear();
        await turn({
          messages: from([]),
          toolCalls: from([toolCall('c1', name, {}, output)]),
        });
        return byRole('TOOL_RESULT')[0].metadata.status;
      };

      it('is ok for a tool result and a successful write', async () => {
        expect(await statusOf('update_summary', '{"summary":"x"}')).toBe('ok');
        expect(
          await statusOf('write_file', "Successfully wrote to '/templates/a'"),
        ).toBe('ok');
        expect(
          await statusOf(
            'edit_file',
            toolMessage("Successfully replaced 1 occurrence(s) in 'a'"),
          ),
        ).toBe('ok');
      });

      it('is error for a rejected output, a failed ToolMessage and Error text', async () => {
        const failing: CurriToolCallStream = {
          callId: 'c1',
          name: 'update_summary',
          input: {},
          output: Promise.reject(new Error('boom')),
        };
        await turn({ messages: from([]), toolCalls: from([failing]) });
        expect(byRole('TOOL_RESULT')[0].metadata.status).toBe('error');

        expect(
          await statusOf('read_file', toolMessage('anything', 'error')),
        ).toBe('error');
        expect(
          await statusOf('analyze_job', 'Error: No job description available.'),
        ).toBe('error');
        expect(
          await statusOf(
            'write_file',
            "Template 'a' is read-only: it is public.",
          ),
        ).toBe('error');
      });

      it('is rejected for a template validator message', async () => {
        expect(await statusOf('write_file', rejection)).toBe('rejected');
        expect(
          await statusOf(
            'edit_file',
            'Section CSS validation failed for "skills".\n\nErrors:\n1. x',
          ),
        ).toBe('rejected');
        expect(
          await statusOf(
            'write_file',
            'Validation failed for sections/skills.hbs.\n\nErrors:\n1. x',
          ),
        ).toBe('rejected');
        // Text that only mentions validation is not a rejection
        expect(await statusOf('read_file', 'validation failed somewhere')).toBe(
          'ok',
        );
      });
    });

    describe('preview images', () => {
      const page = { type: 'image', mimeType: 'image/png', data: 'AAAA' };

      it('saves the converted pages and no output', async () => {
        jest
          .mocked(toPreviewImages)
          .mockResolvedValue(['data:image/jpeg;base64,one']);

        await turn({
          messages: from([]),
          toolCalls: from([
            toolCall(
              'c1',
              'read_file',
              { file_path: '/templates/a/preview.png' },
              [page],
            ),
          ]),
        });

        expect(toPreviewImages).toHaveBeenCalledWith(
          [page],
          expect.any(Function),
        );
        const [result] = byRole('TOOL_RESULT');
        expect(result.metadata.images).toEqual(['data:image/jpeg;base64,one']);
        expect(result.metadata.tool_output).toBe('');
        expect(result.metadata.status).toBe('ok');
      });

      it('keeps no image for a page that fails, and logs it', async () => {
        jest.mocked(toPreviewImages).mockImplementation((_blocks, onError) => {
          onError(new Error('bad png'), 1);
          return Promise.resolve([]);
        });

        await turn({
          messages: from([]),
          toolCalls: from([toolCall('c1', 'read_file', {}, [page])]),
        });

        const [result] = byRole('TOOL_RESULT');
        expect(result.metadata).not.toHaveProperty('images');
        expect(result.metadata.tool_output).toBe('');
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('bad png'),
        );
      });
    });

    describe('live tool calls', () => {
      const live = () => events.filter((e) => e.event === 'tool_call_live');
      const liveMetadata = () =>
        live().map((e) => e.data.metadata as Record<string, unknown>);

      it('announces a call at its start and with its full input, before its saved row', async () => {
        await turn({
          messages: from([
            modelCall('m1', ['Writing.'], {
              tool_calls: [
                { id: 'c1', name: 'write_file', args: { file_path: '/a' } },
              ],
              events: [
                blockStart(0, 'c1', 'write_file'),
                blockFinish(0, 'tool_call', 'c1', 'write_file', {
                  file_path: '/a',
                }),
              ],
            }),
          ]),
          toolCalls: from([
            toolCall('c1', 'write_file', { file_path: '/a' }, 'Successfully'),
          ]),
        });

        expect(liveMetadata()).toMatchObject([
          {
            tool_call_id: 'c1',
            tool_name: 'write_file',
            tool_input: {},
            input_complete: false,
          },
          {
            tool_call_id: 'c1',
            tool_name: 'write_file',
            tool_input: { file_path: '/a' },
            input_complete: true,
          },
        ]);
        expect(live()[0].data).toMatchObject({
          role: 'TOOL_CALL',
          tier: 'supervisor',
          agentName: 'curri',
        });
        const persisted = events.findIndex(
          (e) =>
            e.event === 'message' &&
            e.data.role === 'TOOL_CALL' &&
            (e.data.metadata as Record<string, unknown>).tool_call_id === 'c1',
        );
        const lastLive = events
          .map((e) => e.event)
          .lastIndexOf('tool_call_live');
        expect(persisted).toBeGreaterThan(lastLive);
        // Only the real rows are saved
        expect(
          chatService.addMessage.mock.calls.map(
            ([row]) => (row as { role: string }).role,
          ),
        ).toEqual(['AGENT', 'TOOL_CALL', 'TOOL_RESULT']);
      });

      it('announces a read tool only when its input is complete', async () => {
        await turn({
          messages: from([
            modelCall('m1', [], {
              tool_calls: [
                {
                  id: 'c1',
                  name: 'read_file',
                  args: { file_path: '/skills/cv/SKILL.md' },
                },
              ],
              events: [
                blockStart(0, 'c1', 'read_file'),
                blockFinish(0, 'tool_call', 'c1', 'read_file', {
                  file_path: '/skills/cv/SKILL.md',
                }),
              ],
            }),
          ]),
          toolCalls: from([
            toolCall(
              'c1',
              'read_file',
              { file_path: '/skills/cv/SKILL.md' },
              'rules',
            ),
          ]),
        });

        expect(liveMetadata()).toMatchObject([
          {
            tool_call_id: 'c1',
            tool_input: { file_path: '/skills/cv/SKILL.md' },
            skill: 'cv',
            input_complete: true,
          },
        ]);
      });

      it('announces nothing for a call whose input did not parse', async () => {
        await turn({
          messages: from([
            modelCall('m1', [], {
              events: [
                blockFinish(0, 'invalid_tool_call', 'c1', 'write_file', '{"a'),
              ],
            }),
          ]),
          toolCalls: from([]),
        });

        expect(live()).toEqual([]);
      });

      it('marks the announcement of a started Curri with its task call', async () => {
        await turn({
          messages: from([]),
          toolCalls: from([]),
          subagents: from([
            {
              name: 'general-purpose',
              cause: { tool_call_id: 'call-task' },
              messages: from([
                modelCall('s1', [], {
                  tool_calls: [{ id: 'sc1', name: 'edit_file', args: {} }],
                  events: [
                    blockStart(0, 'sc1', 'edit_file'),
                    blockFinish(0, 'tool_call', 'sc1', 'edit_file', {
                      old_string: 'a',
                    }),
                  ],
                }),
              ]),
              toolCalls: from([toolCall('sc1', 'edit_file', {}, 'ok')]),
            },
          ]),
        });

        expect(live()).toHaveLength(2);
        for (const e of live()) {
          expect(e.data).toMatchObject({
            tier: 'specialist',
            agentName: 'general-purpose',
          });
          expect(e.data.metadata).toMatchObject({
            parent_tool_call_id: 'call-task',
          });
        }
      });

      it('leaves the context metadata to the first saved row', async () => {
        await turn(
          {
            messages: from([
              modelCall('m1', [], {
                tool_calls: [{ id: 'c1', name: 'write_file', args: {} }],
                events: [
                  blockStart(0, 'c1', 'write_file'),
                  blockFinish(0, 'tool_call', 'c1', 'write_file', {}),
                ],
              }),
            ]),
            toolCalls: from([toolCall('c1', 'write_file', {}, 'ok')]),
          },
          {
            contextChanged: true,
            currentContext: { cvId: 'cv-1' },
            previousContext: null,
          },
        );

        for (const metadata of liveMetadata()) {
          expect(metadata.contextChangeEvent).toBeUndefined();
        }
        const withContext = byRole('TOOL_CALL').filter(
          (row) => row.metadata.contextChangeEvent === true,
        );
        expect(withContext).toHaveLength(1);
        expect(state.contextAdded).toBe(true);
      });

      it('logs a failing event stream and still finishes the turn', async () => {
        const call = modelCall('m1', ['hi']);
        call[Symbol.asyncIterator] = () =>
          (async function* () {
            throw new Error('broken events');
          })();

        await turn({ messages: from([call]), toolCalls: from([]) });

        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('broken events'),
        );
        expect(byRole('AGENT')).toHaveLength(1);
      });

      /** A call whose raw events are yielded one by one, with a look in between. */
      const watched = (
        steps: unknown[],
        tool_calls: Array<{
          id: string;
          name: string;
          args: Record<string, unknown>;
        }>,
      ) => {
        const call = modelCall('m1', [], { tool_calls });
        call[Symbol.asyncIterator] = () =>
          (async function* () {
            for (const step of steps) {
              if (typeof step === 'function') {
                (step as () => void)();
              } else {
                yield step;
              }
            }
          })();
        return call;
      };
      const liveCount = () => live().length;

      it('announces each call complete when its block stops, before the next block', async () => {
        const seen: number[] = [];
        const look = () => seen.push(liveCount());
        await turn({
          messages: from([
            watched(
              [
                blockStart(0, 'c1', 'write_file'),
                blockDelta(0, '{"a"'),
                blockDelta(0, ':1}'),
                bedrockStop(0),
                look,
                blockStart(1, 'c2', 'edit_file'),
                blockDelta(1, '{"b":2}'),
                bedrockStop(1),
                look,
                // Bedrock finishes every block at the end of the stream
                blockFinish(0, 'tool_call', 'c1', 'write_file', { a: 1 }),
                blockFinish(1, 'tool_call', 'c2', 'edit_file', { b: 2 }),
              ],
              [
                { id: 'c1', name: 'write_file', args: { a: 1 } },
                { id: 'c2', name: 'edit_file', args: { b: 2 } },
              ],
            ),
          ]),
          toolCalls: from([
            toolCall('c1', 'write_file', { a: 1 }, 'Successfully'),
            toolCall('c2', 'edit_file', { b: 2 }, 'Successfully'),
          ]),
        });

        // c1 start and complete, then c2 start and complete
        expect(seen).toEqual([2, 4]);
        expect(
          liveMetadata().map((m) => [
            m.tool_call_id,
            m.tool_input,
            m.input_complete,
          ]),
        ).toEqual([
          ['c1', {}, false],
          ['c1', { a: 1 }, true],
          ['c2', {}, false],
          ['c2', { b: 2 }, true],
        ]);
      });

      it('completes a call when the next block starts, and at the end of the stream', async () => {
        const seen: number[] = [];
        await turn({
          messages: from([
            watched(
              [
                blockStart(0, 'c1', 'write_file'),
                blockDelta(0, '{"a":1}'),
                blockStart(1, 'c2', 'edit_file'),
                () => seen.push(liveCount()),
                blockDelta(1, ''),
              ],
              [
                { id: 'c1', name: 'write_file', args: { a: 1 } },
                { id: 'c2', name: 'edit_file', args: {} },
              ],
            ),
          ]),
          toolCalls: from([
            toolCall('c1', 'write_file', { a: 1 }, 'ok'),
            toolCall('c2', 'edit_file', {}, 'ok'),
          ]),
        });

        // c1 start, c1 complete, c2 start
        expect(seen).toEqual([3]);
        expect(
          liveMetadata().map((m) => [
            m.tool_call_id,
            m.tool_input,
            m.input_complete,
          ]),
        ).toEqual([
          ['c1', {}, false],
          ['c1', { a: 1 }, true],
          ['c2', {}, false],
          ['c2', {}, true],
        ]);
      });

      it('announces the finish event of a call that was not completed before', async () => {
        await turn({
          messages: from([
            modelCall('m1', [], {
              tool_calls: [{ id: 'c1', name: 'write_file', args: { a: 1 } }],
              events: [
                blockStart(0, 'c1', 'write_file'),
                blockFinish(0, 'tool_call', 'c1', 'write_file', { a: 1 }),
              ],
            }),
          ]),
          toolCalls: from([toolCall('c1', 'write_file', { a: 1 }, 'ok')]),
        });

        expect(liveMetadata().map((m) => m.tool_input)).toEqual([{}, { a: 1 }]);
        expect(liveMetadata().map((m) => m.input_complete)).toEqual([
          false,
          true,
        ]);
      });

      it('announces only the start of a call whose arguments do not parse', async () => {
        await turn({
          messages: from([
            modelCall('m1', [], {
              events: [
                blockStart(0, 'c1', 'write_file'),
                blockDelta(0, '{"a'),
                bedrockStop(0),
                blockFinish(0, 'invalid_tool_call', 'c1', 'write_file', '{"a'),
              ],
            }),
          ]),
          toolCalls: from([]),
        });

        expect(liveMetadata().map((m) => m.tool_input)).toEqual([{}]);
        expect(liveMetadata().map((m) => m.input_complete)).toEqual([false]);
      });
    });

    describe('cv touched', () => {
      it('puts the cv id on the result row even with a summary', async () => {
        await turn({
          messages: from([]),
          toolCalls: from([
            toolCall(
              'c1',
              'update_summary',
              {},
              JSON.stringify({
                summary: 'Summary updated',
                shared_artifacts: { cvId: 'cv-7' },
              }),
            ),
            toolCall('c2', 'get_job', {}, 'plain'),
          ]),
        });

        const [first, second] = byRole('TOOL_RESULT');
        expect(first.metadata).toMatchObject({
          cv_id: 'cv-7',
          tool_output: 'Summary updated',
        });
        expect(second.metadata).not.toHaveProperty('cv_id');
        expect(touched).toEqual(new Set(['cv-7']));
      });
    });
  });
});
