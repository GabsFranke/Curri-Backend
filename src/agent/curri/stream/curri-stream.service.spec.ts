import { ReplaySubject } from 'rxjs';
import { AIMessage } from '@langchain/core/messages';
import { Decimal } from '@prisma/client/runtime/client';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { MessageFactoryService } from '../../agent-streaming/services/message-factory.service';
import { AgentUsageBillingService } from '../billing/agent-usage-billing';
import {
  CurriStreamService,
  type CurriMessageStream,
  type CurriScopeStream,
  type CurriToolCallStream,
  type CurriTurnState,
} from './curri-stream.service';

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
  } = {},
): CurriMessageStream {
  const message = new AIMessage({
    id,
    content: [
      { type: 'reasoning', reasoning: 'thinking' },
      { type: 'text', text: deltas.join('') },
    ] as never,
    // LangChain sets a finish reason on every completed stream
    response_metadata: { finish_reason: 'stop' },
    ...extra,
  });
  return { text: from(deltas), output: Promise.resolve(message) };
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
  const logger = { log: jest.fn(), debug: jest.fn(), error: jest.fn() };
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
    // The skill read gets no rows; the started Curri's text is not shown
    // Curri's text is saved before the tool calls of the same model call
    expect(rows.filter((r) => r.endsWith(':curri'))[0]).toBe('AGENT:curri');
    expect(rows.filter((r) => r === 'AGENT:curri')).toHaveLength(2);
    expect(rows.filter((r) => r.startsWith('AGENT:general'))).toHaveLength(0);
    expect(rows).toContain('TOOL_CALL:general-purpose');
    expect(rows.filter((r) => r.startsWith('TOOL_CALL'))).toHaveLength(3);
    expect(rows.filter((r) => r.startsWith('TOOL_RESULT'))).toHaveLength(3);

    const saved = chatService.addMessage.mock.calls.map(
      ([row]) => row as { role: string; content: string },
    );
    expect(saved).toHaveLength(8);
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

  it('sends the insufficient funds error and aborts the task', async () => {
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
        return Promise.resolve(0);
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
});
