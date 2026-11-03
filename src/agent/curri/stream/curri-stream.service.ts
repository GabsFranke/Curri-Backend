import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import type { AIMessage } from '@langchain/core/messages';
import { ChatService } from 'src/chat/chat.service';
import { LoggerService } from 'src/logger/logger.service';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { MessageFactoryService } from '../../agent-streaming/services/message-factory.service';
import { extractTextContent } from '../../utils/tool-call-detection.util';
import { AgentUsageBillingService } from '../billing/agent-usage-billing';
import { imageBlocks, toPreviewImages } from './preview-images.util';

/** One model call: its text and reasoning deltas, and the finished message. */
export interface CurriMessageStream {
  text: AsyncIterable<string>;
  reasoning?: AsyncIterable<string>;
  output: PromiseLike<AIMessage>;
  /** The raw stream events of the call, when the stream offers them. */
  [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
}

export interface CurriToolCallStream {
  name: string;
  callId: string;
  input: unknown;
  output: PromiseLike<unknown>;
}

/** What Curri and each started Curri expose while they run. */
export interface CurriScopeStream {
  messages: AsyncIterable<CurriMessageStream>;
  toolCalls: AsyncIterable<CurriToolCallStream>;
  subagents?: AsyncIterable<CurriSubagentStream>;
}

export interface CurriSubagentStream extends CurriScopeStream {
  name: string;
  /** The `task` call that started this Curri. */
  cause?: { tool_call_id?: string };
}

/** The run `agent.streamEvents(..., { version: 'v3' })` returns. */
export type CurriRunStream = CurriScopeStream;

/** Mutable state of one turn, read by the caller after the turn ends. */
export interface CurriTurnState {
  credits: number;
  contextAdded: boolean;
}

export interface CurriTurnOptions {
  run: CurriRunStream;
  subscriber: ReplaySubject<string>;
  signal: AbortSignal;
  userId: string;
  sessionId: string;
  taskId: string;
  modelName?: string;
  maxOutputTokens?: number;
  startTime: number;
  /** CV ids written to during the turn. */
  touchedCvIds: Set<string>;
  state: CurriTurnState;
  contextChanged?: boolean;
  currentContext?: Record<string, unknown>;
  previousContext?: Record<string, unknown> | null;
}

const CURRI = 'curri';
const SKILL_READ_TOOLS = new Set(['read_file', 'ls', 'glob', 'grep']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The skill library path a read tool call points at, if it is a skill read. */
function skillPath(name: string, input: unknown): string | undefined {
  if (!SKILL_READ_TOOLS.has(name) || !isRecord(input)) {
    return undefined;
  }
  return [input.file_path, input.path, input.pattern].find(
    (value): value is string =>
      typeof value === 'string' && value.startsWith('/skills'),
  );
}

/** `template-design` for `/skills/template-design/SKILL.md`. */
function skillFolder(path: string): string | undefined {
  return /^\/skills\/([\w.-]+)(?:\/|$)/.exec(path)?.[1];
}

/** The validators' rejection messages (template.backend.ts), by their shape. */
const VALIDATOR_REJECTION =
  /^(?:Global CSS validation failed|Section CSS validation failed for "[^"\n]*"|Style variables validation failed|Validation failed for [^\n]+)\.\n\nErrors:\n/;

type ToolStatus = 'ok' | 'error' | 'rejected';

/**
 * ok, error or rejected. The tool stream hands over the content of a
 * ToolMessage without its status, so the known formats are read from the
 * content: a validator rejection, the `Error:` text of Deep Agents and of our
 * tools, and a file write or edit that did not return Deep Agents' success
 * text.
 */
function toolStatus(
  toolName: string,
  content: string,
  errored: boolean,
): ToolStatus {
  if (VALIDATOR_REJECTION.test(content)) {
    return 'rejected';
  }
  if (errored || content.startsWith('Error:')) {
    return 'error';
  }
  const isWrite = toolName === 'write_file' || toolName === 'edit_file';
  return isWrite && !content.startsWith('Successfully ') ? 'error' : 'ok';
}

/** The text of a content that is a string or an array of text blocks. */
function contentText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((block: unknown) =>
      isRecord(block) && typeof block.text === 'string' ? block.text : '',
    )
    .join('');
}

/**
 * A tool output without its wrappers: a Command (as the `task` tool returns)
 * becomes the text of its last message, and a ToolMessage, live or
 * serialized, becomes its content and error flag.
 */
function unwrapOutput(output: unknown): { value: unknown; errored: boolean } {
  let value = output;
  let isCommand = false;
  if (isRecord(value) && isRecord(value.update)) {
    const messages = value.update.messages;
    if (Array.isArray(messages)) {
      value = messages[messages.length - 1] as unknown;
      isCommand = true;
    }
  }
  if (isRecord(value)) {
    const fields = isRecord(value.kwargs) ? value.kwargs : value;
    if (typeof fields.tool_call_id === 'string' && 'content' in fields) {
      return {
        value: isCommand ? contentText(fields.content) : fields.content,
        errored: fields.status === 'error',
      };
    }
  }
  return { value, errored: false };
}

/** The reasoning text of a finished call, from its `reasoning` blocks. */
function reasoningBlocksText(message: AIMessage): string {
  if (!Array.isArray(message.content)) {
    return '';
  }
  return (message.content as unknown[])
    .map((block) =>
      isRecord(block) &&
      block.type === 'reasoning' &&
      typeof block.reasoning === 'string'
        ? block.reasoning
        : '',
    )
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Whether a model call's stream completed. LangChain ends every completed
 * stream with a finish reason; a stream LangGraph closes at the end of the run
 * after the call failed has neither a reason nor usage.
 */
function isFinished(message: AIMessage): boolean {
  const reason = (
    message.response_metadata as { finish_reason?: unknown } | undefined
  )?.finish_reason;
  return Boolean(reason) || Boolean(message.usage_metadata);
}

/**
 * The ids of a streamed call's tool calls. The stream carries the model's raw
 * message, where a call with no arguments is only an `invalid_tool_call`
 * block (provider-compat turns it into a tool call before it runs).
 */
function toolCallIds(message: AIMessage): string[] {
  const ids = (message.tool_calls ?? []).map((call) => call.id);
  if (Array.isArray(message.content)) {
    for (const block of message.content as Array<{
      type?: unknown;
      id?: unknown;
    }>) {
      if (block.type === 'tool_call' || block.type === 'invalid_tool_call') {
        ids.push(typeof block.id === 'string' ? block.id : undefined);
      }
    }
  }
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/** A model call's reasoning, saved on the first row the call produces. */
interface PendingReasoning {
  metadata: { reasoning: string; reasoning_seconds: number };
  taken: boolean;
}

interface TurnContext extends CurriTurnOptions {
  /** Released when the model call that made a tool call is saved. */
  gates: Map<string, { promise: Promise<void>; release: () => void }>;
  /** By tool call id, for a call whose reasoning no text row carries. */
  reasoning: Map<string, PendingReasoning>;
  /** The `task` calls that have not returned yet. */
  openTasks: Set<string>;
  billed: Set<string>;
  abortRace: Promise<never>;
}

/** One agent of the turn: Curri, or a started Curri. */
interface Scope {
  stream: CurriScopeStream;
  agentName: string;
  /** The `task` call that started this Curri. */
  parentToolCallId?: string;
  /** Resolves when all of the agent's model calls have been handled. */
  messagesDone: Promise<void>;
  finishMessages: () => void;
}

/** Runs one chat turn of Curri and writes the SSE events and chat rows. */
@Injectable()
export class CurriStreamService {
  constructor(
    private readonly chatService: ChatService,
    private readonly messageFactory: MessageFactoryService,
    private readonly usageBilling: AgentUsageBillingService,
    private readonly taskManagementService: TaskManagementService,
    private readonly logger: LoggerService,
  ) {}

  /** Consumes the run until it ends. Throws the run's error, or the abort reason. */
  async streamTurn(options: CurriTurnOptions): Promise<void> {
    const { signal } = options;
    let onAbort: (() => void) | undefined;
    const abortRace = new Promise<never>((_, reject) => {
      // The abort reason is a string such as 'USER_CANCELLED', passed on as is
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      onAbort = () => reject(signal.reason ?? new Error('Aborted'));
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    abortRace.catch(() => undefined);

    const ctx: TurnContext = {
      ...options,
      gates: new Map(),
      reasoning: new Map(),
      openTasks: new Set(),
      billed: new Set(),
      abortRace,
    };
    const consuming = this.consumeScope(ctx, options.run, CURRI);
    consuming.catch(() => undefined);
    try {
      await Promise.race([consuming, abortRace]);
    } finally {
      if (onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  private async consumeScope(
    ctx: TurnContext,
    stream: CurriScopeStream,
    agentName: string,
    parentToolCallId?: string,
  ): Promise<void> {
    let finishMessages!: () => void;
    const messagesDone = new Promise<void>((resolve) => {
      finishMessages = resolve;
    });
    const scope: Scope = {
      stream,
      agentName,
      parentToolCallId,
      messagesDone,
      finishMessages,
    };
    const consumers = [
      this.consumeMessages(ctx, scope),
      this.consumeToolCalls(ctx, scope),
    ];
    if (stream.subagents) {
      consumers.push(this.consumeSubagents(ctx, stream.subagents));
    }
    await Promise.all(consumers);
  }

  private async consumeSubagents(
    ctx: TurnContext,
    subagents: AsyncIterable<CurriSubagentStream>,
  ): Promise<void> {
    const started: Promise<void>[] = [];
    for await (const subagent of subagents) {
      // Without a cause, the only `task` still running started it
      const [onlyTask] = ctx.openTasks.size === 1 ? ctx.openTasks : [];
      const consuming = this.consumeScope(
        ctx,
        subagent,
        subagent.name,
        subagent.cause?.tool_call_id || onlyTask,
      );
      consuming.catch(() => undefined);
      started.push(consuming);
    }
    await Promise.all(started);
  }

  /**
   * Each model call is handled as it arrives, not after the one before it: a
   * call that fails mid-stream (and is retried) never finishes, and LangGraph
   * keeps its stream open until the run ends, so waiting on it would hold back
   * every later call. The first failure still ends the turn at once.
   */
  private async consumeMessages(ctx: TurnContext, scope: Scope): Promise<void> {
    let fail!: (error: unknown) => void;
    const firstFailure = new Promise<never>((_, reject) => (fail = reject));
    firstFailure.catch(() => undefined);
    const consuming = (async () => {
      const handlers: Promise<void>[] = [];
      for await (const message of scope.stream.messages) {
        const handling = this.handleModelCall(ctx, message, scope);
        handling.catch(fail);
        handlers.push(handling);
      }
      await Promise.all(handlers);
    })();
    consuming.catch(() => undefined);
    try {
      await Promise.race([consuming, firstFailure]);
    } finally {
      // No tool row waits on this agent's model calls any more
      scope.finishMessages();
    }
  }

  private async handleModelCall(
    ctx: TurnContext,
    message: CurriMessageStream,
    scope: Scope,
  ): Promise<void> {
    const isCurri = scope.agentName === CURRI;
    // Only Curri talks to the user; a started Curri's text is its report, and
    // its reasoning is saved but not streamed
    const [, streamed] = await Promise.all([
      isCurri ? this.streamText(ctx, message.text) : undefined,
      this.streamReasoning(ctx, message.reasoning, isCurri),
      this.announceToolCalls(ctx, message, scope),
    ]);
    const output = await Promise.race([message.output, ctx.abortRace]);
    await this.billCall(ctx, output, scope.agentName);
    // A call cut off mid-stream has no finish reason and no usage: its
    // partial text is not a reply, and the retry that follows is
    const finished = isFinished(output);
    const reasoningText = streamed?.text || reasoningBlocksText(output);
    const reasoning = reasoningText
      ? {
          reasoning: reasoningText,
          reasoning_seconds: streamed?.seconds ?? 1,
        }
      : undefined;
    const onTextRow =
      isCurri && finished
        ? await this.saveAgentText(ctx, scope, output, reasoning)
        : false;
    // Without a text row, the first tool row of the call carries the reasoning
    if (reasoning && finished && !onTextRow) {
      const pending = { metadata: reasoning, taken: false };
      for (const id of toolCallIds(output)) {
        ctx.reasoning.set(id, pending);
      }
    }
    for (const id of toolCallIds(output)) {
      this.gate(ctx, id).release();
    }
  }

  /**
   * Tells the chat about a tool call while the model is still writing it: when
   * it starts (empty input, except for the read tools, whose input is short and
   * may be a skill read) and when its input is complete. Sent, never saved: the
   * persisted TOOL_CALL row of the same id follows once the call is billed.
   *
   * Providers differ in when they close a block (Bedrock only closes them all
   * at the end of the stream), so the input is collected from the deltas and a
   * call is complete at the first of: the provider's own stop for its block,
   * the start of another block, its finish event, or the end of the stream.
   */
  private async announceToolCalls(
    ctx: TurnContext,
    message: CurriMessageStream,
    scope: Scope,
  ): Promise<void> {
    const open = new Map<number, { id: string; name: string; args: string }>();
    const announced = new Set<string>();
    const announce = (id: string, name: string, args: unknown) => {
      if (!announced.has(id)) {
        announced.add(id);
        this.sendLiveToolCall(ctx, scope, { id, name, args }, true);
      }
    };
    const complete = (index: number) => {
      const block = open.get(index);
      open.delete(index);
      if (!block) {
        return;
      }
      try {
        const args: unknown = block.args ? JSON.parse(block.args) : {};
        announce(block.id, block.name, args);
      } catch {
        // Arguments that do not parse are not announced
      }
    };
    try {
      const iterator: AsyncIterator<unknown> | undefined =
        message[Symbol.asyncIterator]?.();
      if (!iterator) {
        return;
      }
      for (let step = await iterator.next(); !step.done;) {
        const event: unknown = step.value;
        if (isRecord(event)) {
          const content = isRecord(event.content) ? event.content : undefined;
          const delta = isRecord(event.delta) ? event.delta : undefined;
          const payload = isRecord(event.payload) ? event.payload : undefined;
          const stop = isRecord(payload?.contentBlockStop)
            ? payload.contentBlockStop.contentBlockIndex
            : undefined;
          const index = event.index;
          if (event.event === 'content-block-start') {
            for (const other of [...open.keys()]) {
              complete(other);
            }
            if (
              content?.type === 'tool_call_chunk' &&
              typeof index === 'number' &&
              typeof content.id === 'string' &&
              typeof content.name === 'string'
            ) {
              const { id, name } = content;
              open.set(index, { id, name, args: '' });
              if (!SKILL_READ_TOOLS.has(name)) {
                this.sendLiveToolCall(
                  ctx,
                  scope,
                  { id, name, args: {} },
                  false,
                );
              }
            }
          } else if (
            event.event === 'content-block-delta' &&
            delta?.type === 'tool-call-delta' &&
            typeof delta.args === 'string' &&
            typeof index === 'number'
          ) {
            const block = open.get(index);
            if (block) {
              block.args += delta.args;
            }
          } else if (event.event === 'provider' && typeof stop === 'number') {
            complete(stop);
          } else if (event.event === 'content-block-finish') {
            if (typeof index === 'number') {
              open.delete(index);
            }
            if (
              content?.type === 'tool_call' &&
              typeof content.id === 'string' &&
              typeof content.name === 'string'
            ) {
              announce(content.id, content.name, content.args);
            }
          }
        }
        step = await iterator.next();
      }
      for (const index of [...open.keys()]) {
        complete(index);
      }
    } catch (error) {
      this.logger.warn(
        `Could not announce tool calls of ${scope.agentName}: ${getErrorMessage(error)}`,
      );
    }
  }

  private sendLiveToolCall(
    ctx: TurnContext,
    scope: Scope,
    call: { id: string; name: string; args: unknown },
    inputComplete: boolean,
  ): void {
    const tier = scope.agentName === CURRI ? 'supervisor' : 'specialist';
    const row = this.toolCallRow(ctx, scope, call);
    ctx.subscriber.next(
      JSON.stringify({
        event: 'tool_call_live',
        data: {
          ...row,
          metadata: { ...row.metadata, input_complete: inputComplete },
          tier,
          agentName: scope.agentName,
        },
      }),
    );
  }

  private async streamText(
    ctx: TurnContext,
    texts: AsyncIterable<string>,
  ): Promise<void> {
    for await (const text of texts) {
      if (text) {
        ctx.subscriber.next(JSON.stringify({ event: 'token', data: { text } }));
      }
    }
  }

  /**
   * Collects a call's reasoning deltas, and sends them when it is Curri's.
   * The time is from the first delta to the last, at least one second.
   */
  private async streamReasoning(
    ctx: TurnContext,
    deltas: AsyncIterable<string> | undefined,
    send: boolean,
  ): Promise<{ text: string; seconds: number } | undefined> {
    if (!deltas) {
      return undefined;
    }
    let text = '';
    let first = 0;
    let last = 0;
    for await (const delta of deltas) {
      if (!delta) {
        continue;
      }
      last = Date.now();
      first ||= last;
      text += delta;
      if (send) {
        ctx.subscriber.next(
          JSON.stringify({ event: 'reasoning', data: { text: delta } }),
        );
      }
    }
    return text
      ? { text, seconds: Math.max(1, Math.ceil((last - first) / 1000)) }
      : undefined;
  }

  private async consumeToolCalls(
    ctx: TurnContext,
    scope: Scope,
  ): Promise<void> {
    const handlers: Promise<void>[] = [];
    for await (const call of scope.stream.toolCalls) {
      const handling = this.handleToolCall(ctx, call, scope);
      handling.catch(() => undefined);
      handlers.push(handling);
    }
    await Promise.all(handlers);
  }

  private gate(ctx: TurnContext, callId: string) {
    let gate = ctx.gates.get(callId);
    if (!gate) {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => (release = resolve));
      gate = { promise, release };
      ctx.gates.set(callId, gate);
    }
    return gate;
  }

  private async billCall(
    ctx: TurnContext,
    message: AIMessage,
    agentName: string,
  ): Promise<void> {
    const credits = await this.usageBilling.billMessage({
      message,
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      runKey: ctx.taskId,
      taskId: ctx.taskId,
      agentType: agentName,
      fallbackModelName: ctx.modelName,
      billed: ctx.billed,
      onInsufficientFunds: (error, usage) =>
        this.stopForFunds(ctx, error, usage, agentName),
    });
    ctx.state.credits += credits;
  }

  /** Sends today's insufficient-funds error and ends the task. */
  private stopForFunds(
    ctx: TurnContext,
    error: { getResponse: () => unknown },
    usage: {
      model: string;
      promptTokens: number;
      completionTokens: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
    },
    agentName: string,
  ): void {
    const response = error.getResponse() as {
      details?: {
        requiredCents: number;
        availableCents: number;
        shortfallCents: number;
      };
    };
    ctx.subscriber.next(
      JSON.stringify({
        event: 'error',
        data: {
          message:
            'Insufficient funds to continue processing. Please add funds to your account to resume.',
          error: 'InsufficientFunds',
          details: {
            requiredCents: response.details?.requiredCents,
            availableCents: response.details?.availableCents,
            shortfallCents: response.details?.shortfallCents,
          },
          context: {
            sessionId: ctx.sessionId,
            taskId: ctx.taskId,
            tier: agentName === CURRI ? 'supervisor' : 'specialist',
            agentType: agentName,
            model: usage.model,
            tokensAttempted:
              usage.promptTokens +
              usage.completionTokens +
              (usage.cacheReadTokens ?? 0) +
              (usage.cacheWriteTokens ?? 0),
          },
        },
      }),
    );
    try {
      this.taskManagementService
        .getTask(ctx.taskId)
        .abortController.abort('INSUFFICIENT_FUNDS');
    } catch (abortError) {
      this.logger.error(
        `Could not abort task ${ctx.taskId}: ${getErrorMessage(abortError)}`,
      );
    }
  }

  /** Saves the call's text as an AGENT row. Returns false when it has none. */
  private async saveAgentText(
    ctx: TurnContext,
    scope: Scope,
    message: AIMessage,
    reasoning?: PendingReasoning['metadata'],
  ): Promise<boolean> {
    // Reasoning blocks and tool calls are dropped; only the text is kept
    const text = extractTextContent(message);
    if (!text) {
      return false;
    }
    const row = this.messageFactory.createAgentMessage(
      ctx.userId,
      ctx.sessionId,
      CURRI,
      text,
      this.usageBilling.extractUsage(message, ctx.modelName) ?? undefined,
      ctx.modelName,
      ctx.maxOutputTokens,
      this.elapsed(ctx),
      ctx.state.credits,
      this.takeContextMetadata(ctx),
      { tier: 'supervisor', agentName: CURRI, node: 'model_request' },
      { ...this.parentMetadata(scope), ...reasoning },
    );
    await this.emitAndSave(ctx, row, 'supervisor', CURRI);
    return true;
  }

  private parentMetadata(scope: Scope) {
    return scope.parentToolCallId
      ? { parent_tool_call_id: scope.parentToolCallId }
      : {};
  }

  /** The TOOL_CALL row of a call, as it is saved and as it is announced. */
  private toolCallRow(
    ctx: TurnContext,
    scope: Scope,
    call: { id: string; name: string; args: unknown },
    contextMetadata?: ReturnType<CurriStreamService['takeContextMetadata']>,
    reasoning?: PendingReasoning['metadata'],
  ) {
    const { agentName } = scope;
    const skill = skillPath(call.name, call.args);
    const folder = skill && skillFolder(skill);
    return this.messageFactory.createToolCallMessage(
      ctx.userId,
      ctx.sessionId,
      agentName,
      call,
      this.elapsed(ctx),
      ctx.state.credits,
      {
        tier: agentName === CURRI ? 'supervisor' : 'specialist',
        agentName,
        node: 'tools',
      },
      contextMetadata,
      {
        ...this.parentMetadata(scope),
        ...(folder && { skill: folder }),
        ...reasoning,
      },
    );
  }

  private async handleToolCall(
    ctx: TurnContext,
    call: CurriToolCallStream,
    scope: Scope,
  ): Promise<void> {
    const { agentName } = scope;
    const tier = agentName === CURRI ? 'supervisor' : 'specialist';
    const skill = skillPath(call.name, call.input);
    const isTask = call.name === 'task';
    if (isTask) {
      ctx.openTasks.add(call.callId);
    }
    try {
      // The text of the same model call is saved first
      await Promise.race([
        this.gate(ctx, call.callId).promise,
        scope.messagesDone,
        ctx.abortRace,
      ]);
      const pending = ctx.reasoning.get(call.callId);
      const reasoning =
        pending && !pending.taken ? pending.metadata : undefined;
      if (pending && reasoning) {
        pending.taken = true;
      }
      const row = this.toolCallRow(
        ctx,
        scope,
        { id: call.callId, name: call.name, args: call.input },
        this.takeContextMetadata(ctx),
        reasoning,
      );
      await this.emitAndSave(ctx, row, tier, agentName);

      let output: unknown;
      let errored = false;
      try {
        output = await call.output;
      } catch (error) {
        output = getErrorMessage(error);
        errored = true;
      }
      const unwrapped = unwrapOutput(output);
      errored ||= unwrapped.errored;
      const extra: Record<string, unknown> = this.parentMetadata(scope);
      let content = this.stringify(unwrapped.value);
      const pages = imageBlocks(unwrapped.value);
      if (pages.length > 0) {
        const images = await toPreviewImages(pages, (error, page) =>
          this.logger.warn(
            `Could not convert preview page ${page} of ${call.name}: ${getErrorMessage(error)}`,
          ),
        );
        if (images.length > 0) {
          extra.images = images;
        }
        content = '';
      }
      extra.status = toolStatus(call.name, content, errored);
      const { text, contextMetadata, cvId } = this.readToolResult(ctx, content);
      if (cvId) {
        extra.cv_id = cvId;
      }
      const resultRow = this.messageFactory.createToolResultMessage(
        ctx.userId,
        ctx.sessionId,
        agentName,
        call.name,
        // Skill text never enters the chat
        skill ? '' : text,
        call.callId,
        this.elapsed(ctx),
        ctx.state.credits,
        { tier, agentName, node: 'tools' },
        contextMetadata,
        extra,
      );
      await this.emitAndSave(ctx, resultRow, tier, agentName);
    } finally {
      if (isTask) {
        ctx.openTasks.delete(call.callId);
      }
    }
  }

  private stringify(output: unknown): string {
    if (typeof output === 'string') {
      return output;
    }
    return output === undefined ? '' : JSON.stringify(output);
  }

  /** Reads the summary, the context metadata and the CV a tool result names. */
  private readToolResult(
    ctx: TurnContext,
    content: string,
  ): {
    text: string;
    contextMetadata?: Record<string, unknown>;
    cvId?: string;
  } {
    try {
      const parsed = JSON.parse(content) as {
        summary?: string;
        context_metadata?: Record<string, unknown>;
        shared_artifacts?: { cvId?: unknown };
      } | null;
      const cvId = parsed?.shared_artifacts?.cvId;
      if (typeof cvId === 'string' && cvId.length > 0) {
        ctx.touchedCvIds.add(cvId);
      }
      return {
        text: parsed?.summary || content,
        contextMetadata: parsed?.context_metadata,
        cvId: typeof cvId === 'string' && cvId.length > 0 ? cvId : undefined,
      };
    } catch {
      return { text: content };
    }
  }

  /** Context goes on the first AGENT or TOOL_CALL row only. */
  private takeContextMetadata(ctx: TurnContext) {
    const metadata = this.messageFactory.getContextMetadata(
      ctx.state.contextAdded,
      ctx.contextChanged,
      ctx.currentContext,
      ctx.previousContext,
    );
    if (metadata) {
      ctx.state.contextAdded = true;
    }
    return metadata;
  }

  private elapsed(ctx: TurnContext): number {
    return (Date.now() - ctx.startTime) / 1000;
  }

  private async emitAndSave(
    ctx: TurnContext,
    row: Parameters<ChatService['addMessage']>[0],
    tier: string,
    agentName: string,
  ): Promise<void> {
    ctx.subscriber.next(
      JSON.stringify({ event: 'message', data: { ...row, tier, agentName } }),
    );
    try {
      await this.chatService.addMessage(row);
    } catch (error) {
      this.logger.error(
        `Failed to persist message: ${getErrorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
