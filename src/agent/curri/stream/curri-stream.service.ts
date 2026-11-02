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

/** One model call: its text deltas, and the finished message. */
export interface CurriMessageStream {
  text: AsyncIterable<string>;
  output: PromiseLike<AIMessage>;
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

/** Reads of the skill library are internal: they get no chat rows. */
function isSkillAccess(name: string, input: unknown): boolean {
  if (!SKILL_READ_TOOLS.has(name) || typeof input !== 'object' || !input) {
    return false;
  }
  const args = input as Record<string, unknown>;
  return [args.file_path, args.path, args.pattern].some(
    (value) => typeof value === 'string' && value.startsWith('/skills'),
  );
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

interface TurnContext extends CurriTurnOptions {
  /** Released when the model call that made a tool call is saved. */
  gates: Map<string, { promise: Promise<void>; release: () => void }>;
  billed: Set<string>;
  abortRace: Promise<never>;
  /** Curri's model calls have all been handled: no gate waits any more. */
  messagesDone: boolean;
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
      billed: new Set(),
      abortRace,
      messagesDone: false,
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
    scope: CurriScopeStream,
    agentName: string,
  ): Promise<void> {
    const consumers = [
      this.consumeMessages(ctx, scope, agentName),
      this.consumeToolCalls(ctx, scope, agentName),
    ];
    if (scope.subagents) {
      consumers.push(this.consumeSubagents(ctx, scope.subagents));
    }
    await Promise.all(consumers);
  }

  private async consumeSubagents(
    ctx: TurnContext,
    subagents: AsyncIterable<CurriSubagentStream>,
  ): Promise<void> {
    const started: Promise<void>[] = [];
    for await (const subagent of subagents) {
      const consuming = this.consumeScope(ctx, subagent, subagent.name);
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
  private async consumeMessages(
    ctx: TurnContext,
    scope: CurriScopeStream,
    agentName: string,
  ): Promise<void> {
    const isCurri = agentName === CURRI;
    let fail!: (error: unknown) => void;
    const firstFailure = new Promise<never>((_, reject) => (fail = reject));
    firstFailure.catch(() => undefined);
    const consuming = (async () => {
      const handlers: Promise<void>[] = [];
      for await (const message of scope.messages) {
        const handling = this.handleModelCall(ctx, message, agentName);
        handling.catch(fail);
        handlers.push(handling);
      }
      await Promise.all(handlers);
    })();
    consuming.catch(() => undefined);
    try {
      await Promise.race([consuming, firstFailure]);
    } finally {
      if (isCurri) {
        ctx.messagesDone = true;
        for (const gate of ctx.gates.values()) {
          gate.release();
        }
      }
    }
  }

  private async handleModelCall(
    ctx: TurnContext,
    message: CurriMessageStream,
    agentName: string,
  ): Promise<void> {
    const isCurri = agentName === CURRI;
    // Only Curri talks to the user; a started Curri's text is its report
    if (isCurri) {
      for await (const text of message.text) {
        if (text) {
          ctx.subscriber.next(
            JSON.stringify({ event: 'token', data: { text } }),
          );
        }
      }
    }
    const output = await Promise.race([message.output, ctx.abortRace]);
    await this.billCall(ctx, output, agentName);
    // A call cut off mid-stream has no finish reason and no usage: its
    // partial text is not a reply, and the retry that follows is
    if (isCurri && isFinished(output)) {
      await this.saveAgentText(ctx, output);
    }
    for (const id of toolCallIds(output)) {
      this.gate(ctx, id).release();
    }
  }

  private async consumeToolCalls(
    ctx: TurnContext,
    scope: CurriScopeStream,
    agentName: string,
  ): Promise<void> {
    const handlers: Promise<void>[] = [];
    for await (const call of scope.toolCalls) {
      const handling = this.handleToolCall(ctx, call, agentName);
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
      if (ctx.messagesDone) {
        release();
      }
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

  private async saveAgentText(
    ctx: TurnContext,
    message: AIMessage,
  ): Promise<void> {
    // Reasoning blocks and tool calls are dropped; only the text is kept
    const text = extractTextContent(message);
    if (!text) {
      return;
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
    );
    await this.emitAndSave(ctx, row, 'supervisor', CURRI);
  }

  private async handleToolCall(
    ctx: TurnContext,
    call: CurriToolCallStream,
    agentName: string,
  ): Promise<void> {
    const isCurri = agentName === CURRI;
    const tier = isCurri ? 'supervisor' : 'specialist';
    const internal = isSkillAccess(call.name, call.input);

    if (isCurri) {
      // The text of the same model call is saved first
      await Promise.race([this.gate(ctx, call.callId).promise, ctx.abortRace]);
    }
    if (!internal) {
      const row = this.messageFactory.createToolCallMessage(
        ctx.userId,
        ctx.sessionId,
        agentName,
        { id: call.callId, name: call.name, args: call.input },
        this.elapsed(ctx),
        ctx.state.credits,
        { tier, agentName, node: 'tools' },
        this.takeContextMetadata(ctx),
      );
      await this.emitAndSave(ctx, row, tier, agentName);
    }

    let content: string;
    try {
      content = this.stringify(await call.output);
    } catch (error) {
      content = getErrorMessage(error);
    }
    const { text, contextMetadata } = this.readToolResult(ctx, content);
    if (internal) {
      return;
    }
    const resultRow = this.messageFactory.createToolResultMessage(
      ctx.userId,
      ctx.sessionId,
      agentName,
      call.name,
      text,
      call.callId,
      this.elapsed(ctx),
      ctx.state.credits,
      { tier, agentName, node: 'tools' },
      contextMetadata,
    );
    await this.emitAndSave(ctx, resultRow, tier, agentName);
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
  ): { text: string; contextMetadata?: Record<string, unknown> } {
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
