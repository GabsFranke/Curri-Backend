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
  } = {},
): CurriMessageStream {
  const { reasoning, block = 'thinking', ...messageFields } = extra;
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

interface RawEvent {
  event: string;
  index?: number;
  content?: unknown;
  delta?: unknown;
}

/** A model call that also streams raw events, as LangChain's ChatModelStream does. */
function rawCall(
  id: string,
  raw: RawEvent[],
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>,
  text = '',
): CurriMessageStream {
  const message = new AIMessage({
    id,
    content: text ? [{ type: 'text', text }] : [],
    tool_calls: toolCalls,
    response_metadata: { finish_reason: 'stop' },
  });
  const deltas = (type: string, field: string) =>
    raw
      .filter((e) => (e.delta as { type?: string } | undefined)?.type === type)
      .map((e) => (e.delta as Record<string, string>)[field]);
  return {
    text: from(deltas('text-delta', 'text')),
    reasoning: from(deltas('reasoning-delta', 'reasoning')),
    output: Promise.resolve(message),
    [Symbol.asyncIterator]: () => from(raw),
  };
}

const startBlock = (index: number, content: unknown): RawEvent => ({
  event: 'content-block-start',
  index,
  content,
});
const deltaBlock = (index: number, delta: unknown): RawEvent => ({
  event: 'content-block-delta',
  index,
  delta,
});
const finishBlock = (index: number, content: unknown): RawEvent => ({
  event: 'content-block-finish',
  index,
  content,
});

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

  it('saves a row with no text for a reply of reasoning only, so the reasoning is kept', async () => {
    const empty = new AIMessage({
      id: 'm1',
      content: [{ type: 'reasoning', reasoning: 'only thinking' }] as never,
      response_metadata: { finish_reason: 'stop' },
    });

    await turn({
      messages: from([{ text: from([]), output: Promise.resolve(empty) }]),
      toolCalls: from([]),
    });

    expect(chatService.addMessage).toHaveBeenCalledTimes(1);
    const [row] = chatService.addMessage.mock.calls[0] as [
      { role: string; content: string; metadata: Record<string, unknown> },
    ];
    expect(row.role).toBe('AGENT');
    expect(row.content).toBe('');
    expect(row.metadata).toMatchObject({
      reasoning: 'only thinking',
      reasoning_seconds: 1,
    });
    expect(usageBilling.billMessage).toHaveBeenCalledTimes(1);
  });

  it('saves no row for a reply with no text, no tool call and no reasoning', async () => {
    const empty = new AIMessage({
      id: 'm1',
      content: '',
      response_metadata: { finish_reason: 'stop' },
    });

    await turn({
      messages: from([{ text: from([]), output: Promise.resolve(empty) }]),
      toolCalls: from([]),
    });

    expect(chatService.addMessage).not.toHaveBeenCalled();
    expect(usageBilling.billMessage).toHaveBeenCalledTimes(1);
  });

  it('saves no row for the reasoning of a call cut off mid-stream', async () => {
    const cut = new AIMessage({
      id: 'm1',
      content: [{ type: 'reasoning', reasoning: 'cut off' }] as never,
    });

    await turn({
      messages: from([{ text: from([]), output: Promise.resolve(cut) }]),
      toolCalls: from([]),
    });

    expect(chatService.addMessage).not.toHaveBeenCalled();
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

      it('saves the reasoning of an empty reply of a started Curri in its lane', async () => {
        const subagent: CurriSubagentStream = {
          name: 'general-purpose',
          cause: { tool_call_id: 'call-task' },
          messages: from([modelCall('s1', [], { reasoning: ['weighing it'] })]),
          toolCalls: from([]),
        };

        await turn({
          messages: from([]),
          toolCalls: from([]),
          subagents: from([subagent]),
        });

        const [row] = byRole('AGENT');
        expect(row.content).toBe('');
        expect(row.agent_type).toBe('general-purpose');
        expect(row.metadata).toMatchObject({
          reasoning: 'weighing it',
          parent_tool_call_id: 'call-task',
          tier: 'specialist',
        });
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
        expect(
          await statusOf(
            'write_file',
            'Scene check failed.\n\nErrors:\n1. scene.js must export default an object of spots\n\nFix scene.js and write it again.',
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

  describe('block events', () => {
    const blockEvents = () =>
      events.filter((e) => e.event.startsWith('block_'));
    const compact = () =>
      blockEvents().map((e) => {
        const { key, text, input } = e.data as {
          key: string;
          text?: string;
          input?: unknown;
        };
        return [e.event, key, text ?? input].filter((x) => x !== undefined);
      });
    const savedRows = () =>
      chatService.addMessage.mock.calls.map(
        ([row]) => row as { role: string; metadata: Record<string, unknown> },
      );

    it('follows the Bedrock sequence: thinking, two tool calls, finishes at the end', async () => {
      const args1 = { file_path: '/skills/cv/SKILL.md' };
      const args2 = { user_facing_msg: 'Shortening' };
      const call = rawCall(
        'm1',
        [
          { event: 'message-start' },
          startBlock(0, { type: 'reasoning', reasoning: '' }),
          deltaBlock(0, { type: 'reasoning-delta', reasoning: 'Let me ' }),
          deltaBlock(0, { type: 'reasoning-delta', reasoning: 'think' }),
          startBlock(1, {
            type: 'tool_call_chunk',
            id: 'call-1',
            name: 'read_file',
            args: '',
          }),
          deltaBlock(1, { type: 'tool-call-delta', args: '{"file_path":' }),
          deltaBlock(1, {
            type: 'tool-call-delta',
            args: '"/skills/cv/SKILL.md"}',
          }),
          startBlock(2, {
            type: 'tool_call_chunk',
            id: 'call-2',
            name: 'update_summary',
            args: '',
          }),
          deltaBlock(2, {
            type: 'tool-call-delta',
            args: JSON.stringify(args2),
          }),
          finishBlock(0, { type: 'reasoning', reasoning: 'Let me think' }),
          finishBlock(1, { type: 'tool_call', id: 'call-1', args: args1 }),
          finishBlock(2, { type: 'tool_call', id: 'call-2', args: args2 }),
          { event: 'message-finish' },
        ],
        [
          { id: 'call-1', name: 'read_file', args: args1 },
          { id: 'call-2', name: 'update_summary', args: args2 },
        ],
      );

      await turn({
        messages: from([call]),
        toolCalls: from([
          toolCall('call-1', 'read_file', args1, 'rules'),
          toolCall('call-2', 'update_summary', args2, 'ok'),
        ]),
      });

      expect(compact()).toEqual([
        ['block_start', 'task-1:1:0'],
        ['block_delta', 'task-1:1:0', 'Let me '],
        ['block_delta', 'task-1:1:0', 'think'],
        ['block_end', 'task-1:1:0'],
        ['block_start', 'call-1'],
        ['block_end', 'call-1', args1],
        ['block_start', 'call-2'],
        ['block_end', 'call-2', args2],
      ]);
      expect(blockEvents()[0].data).toEqual({
        key: 'task-1:1:0',
        callId: 'task-1:1',
        blockIndex: 0,
        kind: 'thinking',
        agent: { name: 'curri', parentToolCallId: null },
      });
      expect(blockEvents()[4].data).toEqual({
        key: 'call-1',
        callId: 'task-1:1',
        blockIndex: 1,
        kind: 'tool_call',
        agent: { name: 'curri', parentToolCallId: null },
        toolName: 'read_file',
        toolCallId: 'call-1',
      });
      // Tool call 1 ends right when tool call 2 starts
      const order = events.map((e) =>
        e.event.startsWith('block_')
          ? `${e.event}:${String(e.data.key)}`
          : e.event,
      );
      expect(order.indexOf('block_end:call-1')).toBe(
        order.indexOf('block_start:call-2') - 1,
      );
      // Every block ends before the first saved row
      expect(order.lastIndexOf('block_end:call-2')).toBeLessThan(
        order.indexOf('message'),
      );
      // The older events stay
      expect(
        events.filter((e) => e.event === 'reasoning').map((e) => e.data.text),
      ).toEqual(['Let me ', 'think']);
    });

    it('ends a text block when the tool call after it starts', async () => {
      const call = rawCall(
        'm1',
        [
          startBlock(0, { type: 'text', text: '' }),
          deltaBlock(0, { type: 'text-delta', text: 'Looking' }),
          deltaBlock(0, { type: 'text-delta', text: ' now.' }),
          startBlock(1, {
            type: 'tool_call_chunk',
            id: 'call-1',
            name: 'get_job',
            args: '',
          }),
          finishBlock(0, { type: 'text', text: 'Looking now.' }),
          finishBlock(1, { type: 'tool_call', id: 'call-1', args: {} }),
        ],
        [{ id: 'call-1', name: 'get_job', args: {} }],
        'Looking now.',
      );

      await turn({
        messages: from([call]),
        toolCalls: from([toolCall('call-1', 'get_job', {}, 'ok')]),
      });

      expect(compact()).toEqual([
        ['block_start', 'task-1:1:0'],
        ['block_delta', 'task-1:1:0', 'Looking'],
        ['block_delta', 'task-1:1:0', ' now.'],
        ['block_end', 'task-1:1:0'],
        ['block_start', 'call-1'],
        // Empty input is {}
        ['block_end', 'call-1', {}],
      ]);
      expect(blockEvents()[0].data).toMatchObject({ kind: 'text' });
      expect(
        events.filter((e) => e.event === 'token').map((e) => e.data.text),
      ).toEqual(['Looking', ' now.']);
    });

    it('numbers the model calls in the order they start', async () => {
      const text = (id: string) =>
        rawCall(
          id,
          [
            startBlock(0, { type: 'text', text: '' }),
            deltaBlock(0, { type: 'text-delta', text: id }),
          ],
          [],
          id,
        );

      await turn({
        messages: from([text('a'), text('b')]),
        toolCalls: from([]),
      });

      expect(
        blockEvents()
          .filter((e) => e.event === 'block_start')
          .map((e) => e.data.callId),
      ).toEqual(['task-1:1', 'task-1:2']);
    });

    it('marks the blocks of a started Curri with its parent and sends no text for it', async () => {
      const sub = rawCall(
        's1',
        [
          startBlock(0, { type: 'reasoning', reasoning: '' }),
          deltaBlock(0, { type: 'reasoning-delta', reasoning: 'hmm' }),
          startBlock(1, { type: 'text', text: '' }),
          deltaBlock(1, { type: 'text-delta', text: 'my report' }),
          startBlock(2, {
            type: 'tool_call_chunk',
            id: 'call-sub',
            name: 'get_cv_by_id',
            args: '',
          }),
          deltaBlock(2, { type: 'tool-call-delta', args: '{"id":"cv-1"}' }),
        ],
        [{ id: 'call-sub', name: 'get_cv_by_id', args: { id: 'cv-1' } }],
        'my report',
      );
      const run: CurriScopeStream = {
        messages: from([]),
        toolCalls: from([
          toolCall('call-task', 'task', { description: 'tailor' }, 'report'),
        ]),
        subagents: from([
          {
            name: 'general-purpose',
            cause: { tool_call_id: 'call-task' },
            messages: from([sub]),
            toolCalls: from([
              toolCall('call-sub', 'get_cv_by_id', { id: 'cv-1' }, '{}'),
            ]),
          },
        ]),
      };

      await turn(run);

      const starts = blockEvents().filter((e) => e.event === 'block_start');
      expect(starts.map((e) => e.data.kind)).toEqual(['thinking', 'tool_call']);
      for (const start of starts) {
        expect(start.data.agent).toEqual({
          name: 'general-purpose',
          parentToolCallId: 'call-task',
        });
      }
      expect(JSON.stringify(blockEvents())).not.toContain('my report');
      expect(events.filter((e) => e.event === 'token')).toHaveLength(0);
      const end = blockEvents().find(
        (e) => e.event === 'block_end' && e.data.key === 'call-sub',
      );
      expect(end?.data.input).toEqual({ id: 'cv-1' });
    });

    it('sends an unparseable tool input as invalid', async () => {
      const call = rawCall(
        'm1',
        [
          startBlock(0, {
            type: 'tool_call_chunk',
            id: 'call-1',
            name: 'update_summary',
            args: '',
          }),
          deltaBlock(0, { type: 'tool-call-delta', args: '{"user_facing' }),
        ],
        [{ id: 'call-1', name: 'update_summary', args: {} }],
      );

      await turn({
        messages: from([call]),
        toolCalls: from([toolCall('call-1', 'update_summary', {}, 'ok')]),
      });

      expect(blockEvents().map((e) => e.data)).toEqual([
        expect.objectContaining({ key: 'call-1', kind: 'tool_call' }),
        { key: 'call-1', input: null, invalid: true },
      ]);
    });

    it('does not fail the turn when the event stream breaks', async () => {
      const broken = rawCall('m1', [], []);
      broken[Symbol.asyncIterator] = () =>
        (async function* () {
          yield startBlock(0, { type: 'text', text: '' });
          throw new Error('stream broke');
        })();

      await expect(
        turn({ messages: from([broken]), toolCalls: from([]) }),
      ).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalled();
      expect(blockEvents().map((e) => e.event)).toEqual([
        'block_start',
        'block_end',
      ]);
    });

    it('does not fail the turn when an event cannot be sent', async () => {
      const call = rawCall(
        'm1',
        [startBlock(0, { type: 'text', text: '' })],
        [],
        'hi',
      );
      subscriber.next = () => {
        throw new Error('closed');
      };

      await expect(
        turn({ messages: from([call]), toolCalls: from([]) }),
      ).resolves.toBeUndefined();

      expect(chatService.addMessage).toHaveBeenCalledTimes(1);
    });

    it('puts call_id, key and block_index on the saved rows', async () => {
      const call = rawCall(
        'm1',
        [
          startBlock(0, { type: 'text', text: '' }),
          deltaBlock(0, { type: 'text-delta', text: 'Hi' }),
          startBlock(1, {
            type: 'tool_call_chunk',
            id: 'call-1',
            name: 'get_job',
            args: '',
          }),
        ],
        [{ id: 'call-1', name: 'get_job', args: {} }],
        'Hi',
      );

      await turn({
        messages: from([call]),
        toolCalls: from([toolCall('call-1', 'get_job', {}, 'ok')]),
      });

      const byRole = (role: string) => savedRows().find((r) => r.role === role);
      expect(byRole('AGENT')?.metadata).toMatchObject({
        call_id: 'task-1:1',
        key: 'task-1:1:text',
      });
      expect(byRole('TOOL_CALL')?.metadata).toMatchObject({
        call_id: 'task-1:1',
        key: 'call-1',
        block_index: 1,
      });
      expect(byRole('TOOL_RESULT')?.metadata).toMatchObject({
        call_id: 'task-1:1',
        key: 'call-1',
      });
      expect(byRole('TOOL_RESULT')?.metadata).not.toHaveProperty('block_index');
    });

    it('puts call_id on the rows of a call that streams no raw events', async () => {
      await turn({
        messages: from([
          modelCall('m1', ['one'], {
            tool_calls: [{ id: 'c1', name: 'update_summary', args: {} }],
          }),
        ]),
        toolCalls: from([toolCall('c1', 'update_summary', {}, 'ok')]),
      });

      const toolRow = savedRows().find((r) => r.role === 'TOOL_CALL');
      expect(toolRow?.metadata).toMatchObject({
        call_id: 'task-1:1',
        key: 'c1',
      });
      expect(toolRow?.metadata).not.toHaveProperty('block_index');
      expect(blockEvents()).toHaveLength(0);
    });
  });
});
