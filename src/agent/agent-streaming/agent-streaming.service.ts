import { Injectable } from '@nestjs/common';
import { ChatRole } from '@prisma/client';
import type { AIMessage } from '@langchain/core/messages';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { FileAttachmentHandlerService } from './services/file-attachment-handler.service';
import { CvThumbnailTriggerService } from './services/cv-thumbnail-trigger.service';
import { UiActionQueueService } from './services/ui-action-queue.service';
import { quotaEventEmitter, QuotaEvent } from '../utils/quota-event-emitter';
import { randomUUID } from 'crypto';
import { TodoService } from 'src/task-management/services/todo.service';
import { ChatService } from 'src/chat/chat.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import type { ThinkingLevel } from 'src/models-config/types';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';
import { AgentUsageBillingService } from '../curri/billing/agent-usage-billing';
import { CurriAgentService } from '../curri/curri-agent.service';
import {
  CurriStreamService,
  type CurriRunStream,
  type CurriTurnState,
} from '../curri/stream/curri-stream.service';

@Injectable()
export class AgentStreamingService {
  constructor(
    private readonly logger: LoggerService,
    private readonly curriAgent: CurriAgentService,
    private readonly curriStream: CurriStreamService,
    private readonly fileAttachmentHandler: FileAttachmentHandlerService,
    private readonly cvThumbnailTrigger: CvThumbnailTriggerService,
    private readonly uiActionQueue: UiActionQueueService,
    private readonly todoService: TodoService,
    private readonly usageBilling: AgentUsageBillingService,
    private readonly chatService: ChatService,
    private readonly llmProxyService: LlmProxyService,
  ) {}

  async executeAndStream(
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    initialState: Record<string, unknown>,
    signal: AbortSignal,
    taskId: string,
    modelGroup: 'quality' | 'fast',
    provider?: string,
    modelName?: string,
    maxOutputTokens?: number,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    contextAlreadyAddedInSession?: boolean,
    thinkingLevel?: ThinkingLevel,
  ): Promise<void> {
    this.logger.log(
      `Executing and streaming Curri for user ${authUserId} in session ${sessionId}.`,
    );

    const touchedCvIds = new Set<string>(); // CV IDs written to during execution

    // Set up callback for todo update events (create, update, auto-completion)
    this.todoService.setTodoUpdateCallback(
      sessionId,
      (completedSessionId: string) => {
        if (completedSessionId === sessionId) {
          this.logger.debug(
            `Todo update detected for session ${sessionId} - emitting TODOS_UPDATED UI action`,
          );

          const uiAction = {
            id: randomUUID(),
            type: 'TODOS_UPDATED' as const,
            payload: { sessionId },
          };

          this.uiActionQueue.queueAction(
            sessionId,
            uiAction,
            subscriber,
            'system',
            'todo_service',
          );
        }
      },
    );

    // Track cumulative execution time and credits
    const startTime = Date.now();
    const turnState: CurriTurnState = {
      credits: 0,
      contextAdded: contextAlreadyAddedInSession || false,
    };

    // Set up quota event listener for this execution
    const quotaEventHandler = (event: QuotaEvent) => {
      this.logger.debug(
        `Quota event received: ${event.type} for ${event.agentName} (event session: ${event.sessionId}, event task: ${event.taskId}, current session: ${sessionId}, current task: ${taskId})`,
      );

      // Only handle events for this session/task
      if (event.sessionId === sessionId || event.taskId === taskId) {
        this.logger.debug(`Quota event matched - processing UI action`);

        // Emit UI action for quota event
        const uiAction = {
          id: randomUUID(),
          type: event.type,
          payload: {
            agentName: event.agentName,
            message: event.message,
            retryDelay: event.retryDelay,
          },
        };

        this.uiActionQueue.queueAction(
          sessionId,
          uiAction,
          subscriber,
          'agent', // tier
          event.agentName,
        );
      } else {
        this.logger.debug(`Quota event ignored - session/task mismatch`);
      }
    };

    // Register quota event listener
    quotaEventEmitter.onQuotaEvent(quotaEventHandler);

    // Ends the run when the stream fails, as well as when the task is aborted
    const runAbort = new AbortController();
    const forwardAbort = () => runAbort.abort(signal.reason);
    if (signal.aborted) {
      forwardAbort();
    } else {
      signal.addEventListener('abort', forwardAbort, { once: true });
    }

    try {
      // Create emitUiAction callback for tools
      const emitUiAction = (
        uiAction: import('../dto/ui-action.dto').UiActionDto,
      ) => {
        this.uiActionQueue.queueAction(
          sessionId,
          uiAction,
          subscriber,
          'specialist', // Default tier, will be overridden by actual tier in handler if needed
          'curri',
        );
      };

      // Calls that are not in the run's messages, so the stream never bills them
      const billed = new Set<string>();
      const billExtraCall = async (
        usage: TokenUsage | null,
        callId: string,
      ): Promise<void> => {
        if (!usage) {
          return;
        }
        try {
          turnState.credits += await this.usageBilling.billUsage({
            usage,
            callId,
            userId: authUserId,
            sessionId,
            runKey: taskId,
            taskId,
            agentType: 'curri',
            billed,
            onInsufficientFunds: (error) => {
              const response = error.getResponse() as {
                details?: Record<string, unknown>;
              };
              subscriber.next(
                JSON.stringify({
                  event: 'error',
                  data: {
                    message:
                      'Insufficient funds to continue processing. Please add funds to your account to resume.',
                    error: 'InsufficientFunds',
                    details: response.details,
                    context: { sessionId, taskId, agentType: 'curri' },
                  },
                }),
              );
              runAbort.abort('INSUFFICIENT_FUNDS');
            },
          });
        } catch (error) {
          this.logger.error(
            `Could not bill ${callId} of task ${taskId}: ${getErrorMessage(error)}`,
          );
        }
      };

      // A system row in the chat: sent to the subscriber and saved
      const emitEventRow = async (
        content: string,
        metadata: Record<string, unknown>,
      ): Promise<void> => {
        const row = {
          auth0_user_id: authUserId,
          session_id: sessionId,
          role: ChatRole.SYSTEM,
          content,
          metadata,
        };
        subscriber.next(
          JSON.stringify({
            event: 'message',
            data: {
              ...row,
              agent_type: null,
              tier: 'supervisor',
              agentName: 'Curri',
            },
          }),
        );
        try {
          await this.chatService.addMessage(row);
        } catch (error) {
          this.logger.error(
            `Failed to persist message: ${getErrorMessage(error)}`,
            error instanceof Error ? error.stack : undefined,
          );
        }
      };
      const modelLabel = (id: string | undefined) =>
        (id && this.llmProxyService.getModelMetadata(id)?.name) ||
        id ||
        'the model';

      const context = (initialState.context ?? {}) as Record<string, unknown>;
      const agent = (await this.curriAgent.createAgent({
        userId: authUserId,
        sessionId,
        taskId,
        modelGroup,
        provider,
        emitUiAction,
        thinkingLevel,
        onSummarizationCall: async (message: AIMessage) => {
          await billExtraCall(
            this.usageBilling.extractUsage(message, modelName),
            `summary:${message.id ?? randomUUID()}`,
          );
          await emitEventRow(
            "Earlier messages were summarized to keep the conversation within the model's context.",
            { type: 'context_summarized' },
          );
        },
        onModelFallback: async (fromModelId, toModelId) => {
          const from = modelLabel(fromModelId);
          const to = modelLabel(toModelId);
          await emitEventRow(
            `Switched to ${to}: ${from} is over its usage limit.`,
            {
              type: 'model_fallback',
              from_model: from,
              to_model: to,
            },
          );
        },
        onJobAnalysisUsage: (usage) =>
          billExtraCall(usage, `job-analysis:${randomUUID()}`),
      })) as unknown as {
        streamEvents(
          input: unknown,
          config: Record<string, unknown>,
        ): Promise<unknown>;
      };

      const run = (await agent.streamEvents(initialState, {
        version: 'v3',
        signal: runAbort.signal,
        recursionLimit: 100,
        configurable: { thread_id: `curri:${sessionId}`, emitUiAction },
        context: { ...context, userId: authUserId, sessionId, taskId },
      })) as CurriRunStream;

      await this.curriStream.streamTurn({
        run,
        subscriber,
        signal: runAbort.signal,
        userId: authUserId,
        sessionId,
        taskId,
        modelName,
        maxOutputTokens,
        startTime,
        touchedCvIds,
        state: turnState,
        contextChanged,
        currentContext,
        previousContext,
      });

      this.logger.debug('Stream iteration completed normally');
    } catch (error: unknown) {
      runAbort.abort();
      if (signal.aborted) {
        // The abort reason is the run's error: 'USER_CANCELLED', 'TIMEOUT', ...
        this.logger.log(
          `Stream aborted (reason: ${String(signal.reason ?? 'UNKNOWN')}).`,
        );
      } else if (
        error instanceof Error &&
        error.message.includes('AbortError')
      ) {
        // Check abort reason
        const abortReason =
          error &&
          typeof error === 'object' &&
          'cause' in error &&
          typeof error.cause === 'string'
            ? error.cause
            : 'UNKNOWN';

        if (abortReason === 'USER_CANCELLED') {
          this.logger.log('Stream aborted by user cancellation.');
        } else if (abortReason === 'TIMEOUT') {
          this.logger.warn('Stream aborted due to timeout.');
        } else if (abortReason === 'INSUFFICIENT_FUNDS') {
          this.logger.warn('Stream aborted due to insufficient funds.');
        } else {
          this.logger.warn(`Stream aborted (reason: ${abortReason}).`);
        }
      } else {
        const errorMessage = getErrorMessage(error, 'Agent stream failed');
        this.logger.error(
          `Agent stream error: ${errorMessage}`,
          error instanceof Error ? error.stack : '',
        );
        this.logger.error(`Error details: ${JSON.stringify(error, null, 2)}`);
        subscriber.next(
          JSON.stringify({
            event: 'error',
            data: { message: 'An error occurred during the stream.' },
          }),
        );
      }
    } finally {
      this.logger.log('Stream finished.');
      signal.removeEventListener('abort', forwardAbort);

      // Remove quota event listener
      quotaEventEmitter.removeQuotaEventHandler(quotaEventHandler);

      // Force flush any pending UI actions before completing (with rate limiting)
      await this.uiActionQueue.forceFlush(sessionId, subscriber);

      // Calculate elapsed time
      const elapsedTime = (Date.now() - startTime) / 1000; // Convert to seconds

      this.logger.log(
        `Agent execution completed. Elapsed time: ${elapsedTime.toFixed(2)}s, Credits used: ${turnState.credits.toFixed(4)} cents`,
      );

      // Trigger thumbnail generation after completion. The trigger no-ops when
      // the run touched no CVs, so it needs no agent-type gate.
      this.cvThumbnailTrigger.triggerCvThumbnailGeneration(
        authUserId,
        initialState,
        touchedCvIds,
      );

      subscriber.next(
        JSON.stringify({
          event: 'end',
          data: {
            status: 'COMPLETE',
          },
        }),
      );
      subscriber.complete();

      // Cleanup UI action queue after stream completes
      this.uiActionQueue.cleanup(sessionId);

      // Cleanup todo update callback
      this.todoService.removeTodoUpdateCallback(sessionId);
    }
  }

  // Delegate file attachment methods to the handler service
  async uploadFileToStorage(
    fileBuffer: Buffer,
    storageKey: string,
    contentType: string,
  ) {
    return this.fileAttachmentHandler.uploadFileToStorage(
      fileBuffer,
      storageKey,
      contentType,
    );
  }

  async getAttachmentDownloadUrl(storageKey: string) {
    return this.fileAttachmentHandler.getAttachmentDownloadUrl(storageKey);
  }

  async handleChatAttachment(
    file: Express.Multer.File,
    sanitizedUserId: string,
    sessionId: string,
  ) {
    return this.fileAttachmentHandler.handleChatAttachment(
      file,
      sanitizedUserId,
      sessionId,
    );
  }
}
