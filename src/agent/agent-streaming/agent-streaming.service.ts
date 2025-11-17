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
import { WorkflowPersistenceService } from '../services/workflow-persistence.service';

@Injectable()
export class AgentStreamingService {
  constructor(
    private readonly logger: LoggerService,
    private readonly graphStreamHandler: GraphStreamHandlerService,
    private readonly executorStreamHandler: ExecutorStreamHandlerService,
    private readonly fileAttachmentHandler: FileAttachmentHandlerService,
    private readonly cvThumbnailTrigger: CvThumbnailTriggerService,
    private readonly workflowPersistence: WorkflowPersistenceService,
  ) {
    this.logger.setPath('agent/agent-streaming');
  }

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
  ): Promise<void> {
    this.logger.log(
      `Executing and streaming agent ${agentType} for user ${authUserId} in session ${sessionId}.`,
    );

    const processedToolCalls = new Set<string>();
    const createdCvIds = new Set<string>(); // Track CV IDs created during execution
    const streamedMessageIds = new Set<string>(); // Track message IDs that have been streamed to prevent duplicates
    const billedMessageIds = new Set<string>(); // Track LLM calls that have been billed to prevent double-billing

    // Track cumulative execution time and credits
    const startTime = Date.now();
    let cumulativeCreditsUsed = 0;

    // Track if we've sent the first agent message (for context metadata)
    let firstAgentMessageSent = false;

    // Track workflow session ID for persistence
    let workflowSessionId: string | undefined;

    try {
      // Load existing workflow from database if available
      // This is done asynchronously and won't block if database is unavailable
      try {
        const loadedWorkflow =
          await this.workflowPersistence.loadWorkflow(sessionId);
        if (loadedWorkflow) {
          this.logger.debug(
            `Loaded existing workflow session ${loadedWorkflow.sessionId} with ${loadedWorkflow.tasks.length} tasks`,
          );
          workflowSessionId = loadedWorkflow.sessionId;
          // Merge loaded workflow into initial state
          initialState.workflow_plan = loadedWorkflow.tasks;
          // Calculate current_task_index from task statuses
          const inProgressIndex = loadedWorkflow.tasks.findIndex(
            (t) => t.status === 'in_progress',
          );
          initialState.current_task_index =
            inProgressIndex >= 0 ? inProgressIndex : 0;
          // Populate completed_task_ids from completed tasks
          initialState.completed_task_ids = loadedWorkflow.tasks
            .filter((t) => t.status === 'completed')
            .map((t) => t.id);
        }
      } catch (loadError) {
        // Log error but continue with in-memory workflow (fallback)
        this.logger.warn(
          `Failed to load workflow from database, continuing with in-memory workflow: ${loadError instanceof Error ? loadError.message : 'Unknown error'}`,
        );
      }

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
      let streamInput: Record<string, unknown> | unknown = initialState;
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
            const userMessage =
              (initialState.messages as Array<{ content: string }>)?.[0]
                ?.content ||
              initialState.userMessage ||
              '';

            streamInput = new Command({ resume: userMessage }) as unknown;
          }
        } catch (error) {
          // If getState fails, continue with normal execution
          this.logger.debug(
            `Could not check for pending interrupts: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
        }
      }

      const stream = isGraph
        ? await agentExecutor.stream(
            streamInput as Record<string, unknown>,
            {
              signal,
              recursionLimit: 100,
              configurable: {
                thread_id: sessionId, // Use sessionId as thread_id for state persistence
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

          // Log detailed chunk information for debugging
          this.logger.debug(
            `Processing node: ${nodeName}`,
            JSON.stringify({
              hasMessages: !!messages,
              messageCount: messages?.length || 0,
              isPaused: !!(nodeOutput as { is_paused?: boolean })?.is_paused,
              outputKeys: Object.keys(nodeOutput || {}),
            }),
          );
        }

        if (isGraph) {
          const chunkCredits =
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
              firstAgentMessageSent,
              contextChanged,
              currentContext,
              previousContext,
              streamedMessageIds, // Pass the set to track streamed messages
              billedMessageIds, // Pass the set to track billed LLM calls
            );
          if (chunkCredits) {
            cumulativeCreditsUsed += chunkCredits;
          }
          // Mark first agent message as sent if we processed an agent message
          if (!firstAgentMessageSent && chunk) {
            const nodeName = Object.keys(chunk)[0];
            if (nodeName !== 'tools' && nodeName !== '__end__') {
              firstAgentMessageSent = true;
            }
          }

          // Persist workflow updates asynchronously (non-blocking)
          // Check if this chunk contains workflow_plan updates
          if (nodeOutput && 'workflow_plan' in nodeOutput) {
            const workflowPlan = nodeOutput.workflow_plan as Array<{
              index: number;
              id: string;
              depth: number;
              tier: 'supervisor' | 'coordinator' | 'specialist';
              agent: string;
              description: string;
              status:
                | 'pending'
                | 'in_progress'
                | 'completed'
                | 'failed'
                | 'cancelled';
              result?: unknown;
              goal?: string;
              context?: string;
              constraints?: string;
            }>;

            if (workflowPlan && workflowPlan.length > 0) {
              // Save workflow asynchronously without blocking the stream
              this.workflowPersistence
                .saveWorkflow(sessionId, workflowPlan, workflowSessionId)
                .then((savedSessionId) => {
                  if (savedSessionId && !workflowSessionId) {
                    // Store the session ID for subsequent saves
                    workflowSessionId = savedSessionId;
                  }
                })
                .catch((saveError) => {
                  // Log error but don't fail the stream
                  this.logger.warn(
                    `Failed to persist workflow update: ${saveError instanceof Error ? saveError.message : 'Unknown error'}`,
                  );
                });
            }
          }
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
        this.logger.log('Stream aborted by user cancellation.');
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
