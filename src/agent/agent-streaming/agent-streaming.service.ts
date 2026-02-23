import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { Runnable } from '@langchain/core/runnables';
import { StreamChunk } from '../types/agent-stream.types';
import { GraphStreamHandlerService } from './services/graph-stream-handler.service';
import { ExecutorStreamHandlerService } from './services/executor-stream-handler.service';
import { FileAttachmentHandlerService } from './services/file-attachment-handler.service';
import { CvThumbnailTriggerService } from './services/cv-thumbnail-trigger.service';
import { UiActionQueueService } from './services/ui-action-queue.service';
import { quotaEventEmitter, QuotaEvent } from '../utils/quota-event-emitter';
import { randomUUID } from 'crypto';
import { TodoService } from 'src/task-management/services/todo.service';

@Injectable()
export class AgentStreamingService {
  constructor(
    private readonly logger: LoggerService,
    private readonly graphStreamHandler: GraphStreamHandlerService,
    private readonly executorStreamHandler: ExecutorStreamHandlerService,
    private readonly fileAttachmentHandler: FileAttachmentHandlerService,
    private readonly cvThumbnailTrigger: CvThumbnailTriggerService,
    private readonly uiActionQueue: UiActionQueueService,
    private readonly todoService: TodoService,
  ) {}

  async executeAndStream(
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    agentExecutor: Runnable,
    initialState: Record<string, unknown>,
    signal: AbortSignal,
    taskId: string,
    modelName?: string,
    maxOutputTokens?: number,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
    contextAlreadyAddedInSession?: boolean,
  ): Promise<void> {
    this.logger.log(
      `Executing and streaming agent ${agentType} for user ${authUserId} in session ${sessionId}.`,
    );

    const processedToolCalls = new Set<string>();
    const createdCvIds = new Set<string>(); // Track CV IDs created during execution
    const streamedMessageIds = new Set<string>(); // Track message IDs that have been streamed to prevent duplicates
    const billedMessageIds = new Set<string>(); // Track LLM calls that have been billed to prevent double-billing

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
    let cumulativeCreditsUsed = 0;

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
            provider: event.provider,
            fallbackProvider: event.fallbackProvider,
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

    // Track if context has already been added to a message (for context metadata)
    let contextAlreadyAdded = contextAlreadyAddedInSession || false;

    try {
      // Check if the agent is a StateGraph by checking for specific properties
      const isGraph =
        agentExecutor &&
        typeof agentExecutor === 'object' &&
        'stream' in agentExecutor &&
        'invoke' in agentExecutor &&
        // Additional check for StateGraph specific properties
        (agentExecutor.constructor.name === 'CompiledStateGraph' ||
          agentExecutor.constructor.name === 'StateGraph');

      this.logger.debug(
        `isGraph: ${isGraph}, agentExecutor type: ${agentExecutor?.constructor?.name}`,
      );

      // Check if we're resuming from an interrupt
      // This happens when a coordinator called interrupt() and is waiting for user input
      let streamInput: unknown = initialState;
      if (isGraph && 'getState' in agentExecutor) {
        try {
          const currentState = await (
            agentExecutor as unknown as {
              getState: (config: {
                configurable: { thread_id: string };
              }) => Promise<{
                next: string[];
                tasks?: Array<{ interrupts?: unknown[] }>;
              }>;
            }
          ).getState({
            configurable: { thread_id: sessionId },
          });

          // Check if there's a pending interrupt
          const hasPendingInterrupt =
            currentState?.next && currentState.next.length > 0;

          if (hasPendingInterrupt) {
            this.logger.debug(
              'Detected pending interrupt - resuming with user message',
            );
            // Import Command dynamically to avoid circular dependencies
            const { Command } = await import('@langchain/langgraph');

            // Extract user message from initialState
            // Content can be either a string or an array of content parts
            const messageContent = (
              initialState.messages as Array<{
                content: string | Array<{ type: string; text?: string }>;
              }>
            )?.[0]?.content;

            let userMessage = '';
            if (typeof messageContent === 'string') {
              userMessage = messageContent;
            } else if (Array.isArray(messageContent)) {
              // Extract text from content array (format: [{type: 'text', text: '...'}])
              const textPart = messageContent.find(
                (part) => part.type === 'text',
              );
              userMessage = textPart?.text || '';
            } else {
              userMessage =
                (initialState as { userMessage?: string }).userMessage || '';
            }

            this.logger.debug(`Resuming with user message: "${userMessage}"`);

            streamInput = new Command({ resume: userMessage }) as unknown;
          }
        } catch (error) {
          // If getState fails, continue with normal execution
          this.logger.debug(
            `Could not check for pending interrupts: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
        }
      }

      // Create emitUiAction callback for tools
      const emitUiAction = (
        uiAction: import('../dto/ui-action.dto').UiActionDto,
      ) => {
        this.uiActionQueue.queueAction(
          sessionId,
          uiAction,
          subscriber,
          'specialist', // Default tier, will be overridden by actual tier in handler if needed
          agentType,
        );
      };

      const stream = isGraph
        ? await agentExecutor.stream(
            streamInput as Record<string, unknown>,
            {
              signal,
              recursionLimit: 100,
              configurable: {
                thread_id: sessionId, // Use sessionId as thread_id for state persistence
                emitUiAction, // Pass callback to tools
              },
              // Enable subgraph streaming for nested agent visibility
              // Note: These options are part of LangGraph's streaming API
              // TypeScript may not recognize them yet, but they are valid runtime options
              subgraphs: true,
              streamMode: 'updates' as const,
            } as Partial<Record<string, unknown>>,
          ) // Type assertion needed for newer LangGraph streaming options
        : await agentExecutor.stream(initialState, { signal });

      for await (const chunk of stream as AsyncIterable<
        Record<string, unknown>
      >) {
        this.logger.debug({ message: '--- STREAM CHUNK ---', chunk });

        // Extract node information once for both checks
        let nodeName: string | undefined;
        let nodeOutput: Record<string, unknown> | undefined;

        if (isGraph && chunk) {
          // Check if this is a subgraph event
          if (
            Array.isArray(chunk) &&
            chunk.length === 2 &&
            Array.isArray(chunk[0])
          ) {
            // Subgraph event: [namespace[], { nodeName: nodeOutput }]
            const data = chunk[1] as Record<string, unknown>;
            nodeName = Object.keys(data)[0];
            nodeOutput = data[nodeName] as Record<string, unknown>;
          } else {
            // Regular event: { nodeName: nodeOutput }
            nodeName = Object.keys(chunk)[0];
            nodeOutput = chunk[nodeName] as Record<string, unknown>;
          }

          // Early check: Skip chunks without usage_metadata (state bubble-ups from subgraphs)
          // These are chunks where state propagates up from a subgraph to parent, but no new LLM call occurred
          const messages = (
            nodeOutput as { messages?: Array<{ usage_metadata?: unknown }> }
          )?.messages;
          const hasUsageMetadata = messages?.some(
            (msg) =>
              msg.usage_metadata !== undefined && msg.usage_metadata !== null,
          );

          // Skip if no usage_metadata AND no messages (empty state updates like router node)
          // Keep chunks that have messages even without usage_metadata (for tool messages, etc.)
          if (!hasUsageMetadata && (!messages || messages.length === 0)) {
            this.logger.debug(
              `Skipping empty chunk without usage_metadata - node: ${nodeName}`,
            );
            continue; // Skip to next chunk
          }
        }

        if (isGraph) {
          const contextWasAdded =
            await this.graphStreamHandler.handleGraphStreamChunk(
              chunk,
              subscriber,
              authUserId,
              sessionId,
              agentType,
              taskId,
              modelName,
              createdCvIds,
              maxOutputTokens,
              startTime,
              cumulativeCreditsUsed,
              contextAlreadyAdded,
              contextChanged,
              currentContext,
              previousContext,
              streamedMessageIds, // Pass the set to track streamed messages
              billedMessageIds, // Pass the set to track billed LLM calls
            );

          // Track if context was added in this chunk
          if (contextWasAdded.contextAdded) {
            contextAlreadyAdded = true;
          }

          // Track cumulative credits
          if (contextWasAdded.chunkCredits) {
            cumulativeCreditsUsed += contextWasAdded.chunkCredits;
          }

          // Workflow persistence has been removed - using todo system instead
        } else {
          await this.executorStreamHandler.handleExecutorStreamChunk(
            chunk as unknown as StreamChunk,
            subscriber,
            authUserId,
            sessionId,
            agentType,
            processedToolCalls,
            modelName,
            startTime,
            cumulativeCreditsUsed,
          );
        }
      }

      this.logger.debug('Stream iteration completed normally');
    } catch (error: unknown) {
      if (error instanceof Error && error.message.includes('AbortError')) {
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

      // Remove quota event listener
      quotaEventEmitter.removeQuotaEventHandler(quotaEventHandler);

      // Force flush any pending UI actions before completing (with rate limiting)
      await this.uiActionQueue.forceFlush(sessionId, subscriber);

      // Calculate elapsed time
      const elapsedTime = (Date.now() - startTime) / 1000; // Convert to seconds

      this.logger.log(
        `Agent execution completed. Elapsed time: ${elapsedTime.toFixed(2)}s, Credits used: ${cumulativeCreditsUsed.toFixed(4)} cents`,
      );

      // Trigger thumbnail generation for CV-related agents after completion
      if (agentType === 'cv-writer') {
        this.cvThumbnailTrigger.triggerCvThumbnailGeneration(
          authUserId,
          initialState,
          createdCvIds,
        );
      }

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
