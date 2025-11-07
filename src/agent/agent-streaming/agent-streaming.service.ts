import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { randomUUID } from 'crypto';
import { LoggerService } from 'src/logger/logger.service';
import { ChatService } from 'src/chat/chat.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { sanitizeFilename } from 'src/common/utils/path-sanitization.utils';
import { ChatRole, Prisma } from '@prisma/client';
import { Runnable } from '@langchain/core/runnables';
import { StreamChunk } from '../types/agent-stream.types';
import { AddChatMessageDto } from 'src/chat/dto/add-chat-message.dto';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { AIMessage } from '@langchain/core/messages';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';
import { AgentState } from '../types/agent-state';
import { UiActionDto } from '../dto/ui-action.dto';
import { AgentBillingService } from '../services/agent-billing.service';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { CvService } from 'src/cv/cv.service';
import {
  StorageService,
  STORAGE_SERVICE,
  UploadedFileResponse,
} from 'src/storage/storage.service.interface';
import { CHAT_ATTACHMENTS_PREFIX } from './agent-streaming.constants';

@Injectable()
export class AgentStreamingService {
  constructor(
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
    private readonly taskManagementService: TaskManagementService,
    private readonly agentStateDebuggerService: AgentStateDebuggerService,
    private readonly agentBillingService: AgentBillingService,
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
    @Inject(STORAGE_SERVICE)
    private readonly storageService: StorageService,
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

    // Track cumulative execution time and credits
    const startTime = Date.now();
    let cumulativeCreditsUsed = 0;

    // Track if we've sent the first agent message (for context metadata)
    let firstAgentMessageSent = false;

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

      const stream = isGraph
        ? await agentExecutor.stream(initialState, {
            signal,
            recursionLimit: 100,
            configurable: {
              thread_id: sessionId, // Use sessionId as thread_id for state persistence
            },
          })
        : await agentExecutor.stream(initialState, { signal });

      for await (const chunk of stream as AsyncIterable<
        Record<string, unknown>
      >) {
        this.logger.debug({ message: '--- STREAM CHUNK ---', chunk });

        // Log detailed chunk information for debugging
        if (isGraph && chunk) {
          const nodeName = Object.keys(chunk)[0];
          const nodeOutput = chunk[nodeName] as Record<string, unknown>;
          this.logger.debug(
            `Processing node: ${nodeName}`,
            JSON.stringify({
              hasMessages: !!(nodeOutput as { messages?: unknown[] })?.messages,
              messageCount:
                (nodeOutput as { messages?: unknown[] })?.messages?.length || 0,
              isPaused: !!(nodeOutput as { is_paused?: boolean })?.is_paused,
              outputKeys: Object.keys(nodeOutput || {}),
            }),
          );
        }

        if (isGraph) {
          const chunkCredits = await this.handleGraphStreamChunk(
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
        } else {
          this.handleExecutorStreamChunk(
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
        this.triggerCvThumbnailGeneration(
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
  private createAgentMessage(
    authUserId: string,
    sessionId: string,
    agentType: string,
    content: string,
    tokenUsage?: TokenUsage,
    modelName?: string,
    maxOutputTokens?: number,
    elapsedTime?: number,
    creditsUsed?: number,
    contextMetadata?: {
      contextChangeEvent: boolean;
      context: Record<string, unknown>;
      previousContext?: Record<string, unknown> | null;
    },
  ): AddChatMessageDto {
    const totalTokens =
      (tokenUsage?.promptTokens ?? 0) + (tokenUsage?.completionTokens ?? 0);

    return {
      auth0_user_id: authUserId,
      session_id: sessionId,
      role: ChatRole.AGENT,
      content,
      agent_type: agentType,
      metadata: {
        type: 'agent_response',
        agent_type: agentType,
        promptTokens: tokenUsage?.promptTokens,
        completionTokens: tokenUsage?.completionTokens,
        totalTokens: totalTokens,
        modelName: modelName,
        maxOutputTokens: maxOutputTokens,
        ...(contextMetadata && {
          contextChangeEvent: contextMetadata.contextChangeEvent,
          context: contextMetadata.context,
          previousContext: contextMetadata.previousContext,
        }),
      },
      elapsed_time: elapsedTime,
      credits_used:
        creditsUsed !== undefined ? new Prisma.Decimal(creditsUsed) : undefined,
    };
  }

  private createToolCallMessage(
    authUserId: string,
    sessionId: string,
    agentType: string,
    toolCall: { id: string; name: string; args: unknown },
    elapsedTime?: number,
    creditsUsed?: number,
  ): AddChatMessageDto {
    return {
      auth0_user_id: authUserId,
      session_id: sessionId,
      role: ChatRole.TOOL_CALL,
      content: `🔧 ${toolCall.name}`,
      agent_type: agentType,
      metadata: {
        type: 'tool_call',
        tool_name: toolCall.name,
        tool_input: toolCall.args,
        tool_call_id: toolCall.id,
        tool_call: toolCall,
      },
      elapsed_time: elapsedTime,
      credits_used:
        creditsUsed !== undefined ? new Prisma.Decimal(creditsUsed) : undefined,
    };
  }

  private createToolResultMessage(
    authUserId: string,
    sessionId: string,
    agentType: string,
    toolName: string,
    toolResultContent: string,
    toolCallId: string,
    elapsedTime?: number,
    creditsUsed?: number,
  ): AddChatMessageDto {
    return {
      auth0_user_id: authUserId,
      session_id: sessionId,
      role: ChatRole.TOOL_RESULT,
      content: `Result from: ${toolName}`,
      agent_type: agentType,
      metadata: {
        type: 'tool_result',
        tool_name: toolName,
        tool_output: toolResultContent,
        tool_call_id: toolCallId,
      },
      elapsed_time: elapsedTime,
      credits_used:
        creditsUsed !== undefined ? new Prisma.Decimal(creditsUsed) : undefined,
    };
  }

  /**
   * Creates context metadata for the first agent message when context has changed
   */
  private getContextMetadata(
    firstAgentMessageSent: boolean | undefined,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
  ):
    | {
        contextChangeEvent: boolean;
        context: Record<string, unknown>;
        previousContext?: Record<string, unknown> | null;
      }
    | undefined {
    if (!firstAgentMessageSent && contextChanged && currentContext) {
      return {
        contextChangeEvent: true,
        context: currentContext,
        previousContext: previousContext,
      };
    }
    return undefined;
  }

  private async handleGraphStreamChunk(
    chunk: Record<string, unknown>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    taskId: string,
    modelName?: string,
    createdCvIds?: Set<string>,
    maxOutputTokens?: number,
    startTime?: number,
    cumulativeCreditsUsed?: number,
    firstAgentMessageSent?: boolean,
    contextChanged?: boolean,
    currentContext?: Record<string, unknown>,
    previousContext?: Record<string, unknown> | null,
  ): Promise<number> {
    let chunkCredits = 0;
    const nodeName = Object.keys(chunk)[0];
    this.logger.debug(`nodeName: ${nodeName}`);
    const nodeOutput = chunk[nodeName] as Record<string, unknown>;

    // Track hierarchical agent execution
    this.trackHierarchicalExecution(nodeOutput, nodeName, agentType);

    // Extract token usage from the chunk for billing
    const chunkTokenUsage = this.extractTokenUsageFromChunk(
      nodeOutput,
      modelName,
    );

    if (chunkTokenUsage) {
      // Extract hierarchical context from state
      const state = nodeOutput as AgentState;
      const hierarchicalContext = this.extractHierarchicalContext(
        state,
        nodeName,
        agentType,
      );

      this.logger.debug(
        `Billing for chunk usage: ${JSON.stringify(chunkTokenUsage)} (tier: ${hierarchicalContext.tier})`,
      );

      try {
        // Bill for the tokens used in this chunk with hierarchical context
        // Note: AgentMetadata doesn't support custom metadata yet, but we log it for tracking
        await this.agentBillingService.processUsageBilling(
          authUserId,
          chunkTokenUsage,
          {
            sessionId,
            agentTaskId: taskId,
            agentType: agentType,
          },
        );

        // Accumulate credits used
        const chunkCost =
          this.agentBillingService['billingService'].calculateCostInCents(
            chunkTokenUsage,
          );
        chunkCredits = chunkCost.toNumber();

        // Log hierarchical billing
        this.logger.debug(
          `Hierarchical billing: ${chunkCredits.toFixed(4)} cents (tier: ${hierarchicalContext.tier}, coordinator: ${hierarchicalContext.activeCoordinator || 'none'}, specialist: ${hierarchicalContext.activeSpecialist || 'none'}, model: ${chunkTokenUsage.model}, tokens: ${chunkTokenUsage.promptTokens}+${chunkTokenUsage.completionTokens})`,
        );
      } catch (error) {
        if (error instanceof InsufficientFundsException) {
          this.logger.warn(
            `Insufficient funds for user ${authUserId} during task ${taskId}. Aborting agent.`,
          );
          const task = this.taskManagementService.getTask(taskId);
          task.abortController.abort();
        }
        // Re-throw the error to be caught by the main stream handler
        throw error;
      }
    }

    // Record node execution for debugging
    this.agentStateDebuggerService.recordNodeExecution(
      sessionId,
      nodeName,
      chunk,
      nodeOutput,
    );

    // Capture state snapshot after each node execution
    if (nodeOutput && typeof nodeOutput === 'object') {
      this.agentStateDebuggerService.captureStateSnapshot(
        sessionId,
        nodeOutput as AgentState,
        {
          nodeName,
          taskId,
          agentType,
          timestamp: new Date().toISOString(),
        },
      );
    }

    // Log hierarchical state tracking
    this.logHierarchicalState(nodeOutput as AgentState);

    // Track shared artifacts
    this.trackSharedArtifacts(nodeOutput as AgentState, subscriber);

    this.logger.debug(
      `Node output keys: ${Object.keys(nodeOutput || {}).join(', ')}`,
    );
    const nodeOutputWithMessages = nodeOutput as { messages?: unknown[] };
    if (nodeOutputWithMessages?.messages) {
      this.logger.debug(
        `Node has ${nodeOutputWithMessages.messages.length} messages`,
      );
    }

    if (nodeName === '__end__') {
      const nodeOutputWithEndMessages = nodeOutput as {
        messages?: Array<{ content: string }>;
      };
      const finalMessage =
        nodeOutputWithEndMessages.messages?.[
          nodeOutputWithEndMessages.messages.length - 1
        ]?.content || '';
      // Calculate cumulative elapsed time and credits
      const elapsedTime = startTime
        ? (Date.now() - startTime) / 1000
        : undefined;
      const totalCredits =
        cumulativeCreditsUsed !== undefined
          ? cumulativeCreditsUsed + chunkCredits
          : undefined;

      const agentMessage = this.createAgentMessage(
        authUserId,
        sessionId,
        agentType,
        finalMessage,
        chunkTokenUsage ?? undefined,
        modelName,
        maxOutputTokens,
        elapsedTime,
        totalCredits,
      );
      subscriber.next(JSON.stringify({ event: 'message', data: agentMessage }));
      void this.persistMessage(agentMessage);
      return chunkCredits;
    }

    // Handle tool responses (from tool node execution)
    const nodeOutputWithToolMessages = nodeOutput as {
      messages?: Array<{
        content: string;
        constructor: { name: string };
        name: string;
        tool_call_id: string;
      }>;
    };
    if (nodeName === 'tools' && nodeOutputWithToolMessages.messages) {
      this.logger.debug(
        `Processing tools node with ${nodeOutputWithToolMessages.messages.length} messages`,
      );
      for (const message of nodeOutputWithToolMessages.messages) {
        const messageTyped = message as {
          constructor: { name: string };
          content: string;
          name: string;
          tool_call_id: string;
        };
        this.logger.debug(
          `Tool message type: ${messageTyped.constructor.name}, content: ${JSON.stringify(
            messageTyped.content,
          )}`,
        );
        if (messageTyped.content) {
          this.logger.debug(
            `Processing tool response: ${messageTyped.content}`,
          );

          // Try to parse the tool response for uiAction
          let toolResultContent = messageTyped.content;
          try {
            const parsedResponse: {
              uiAction?: UiActionDto;
              summary?: string;
            } = JSON.parse(messageTyped.content) as {
              uiAction?: UiActionDto;
              summary?: string;
            };

            if (parsedResponse.uiAction) {
              // Track CV creation for thumbnail generation
              if (
                parsedResponse.uiAction.type === 'FOCUS_CV' &&
                parsedResponse.uiAction.payload?.cvId &&
                createdCvIds
              ) {
                const cvId = parsedResponse.uiAction.payload.cvId as string;
                createdCvIds.add(cvId);
                this.logger.debug(
                  `Tracked CV creation for thumbnail generation: ${cvId}`,
                );
              }

              // Send uiAction as a separate event
              subscriber.next(
                JSON.stringify({
                  event: 'ui_action',
                  data: parsedResponse.uiAction,
                }),
              );
              // Use summary as the tool result content if available
              toolResultContent =
                parsedResponse.summary ?? 'Tool execution complete.';
            }
          } catch {
            // Not a JSON object, treat as plain text
          }

          // Calculate cumulative elapsed time and credits
          const elapsedTime = startTime
            ? (Date.now() - startTime) / 1000
            : undefined;
          const totalCredits =
            cumulativeCreditsUsed !== undefined
              ? cumulativeCreditsUsed + chunkCredits
              : undefined;

          // Handle tool response as a message
          const toolResponseMessage = this.createToolResultMessage(
            authUserId,
            sessionId,
            agentType,
            messageTyped.name,
            toolResultContent,
            messageTyped.tool_call_id,
            elapsedTime,
            totalCredits,
          );
          subscriber.next(
            JSON.stringify({ event: 'message', data: toolResponseMessage }),
          );
          void this.persistMessage(toolResponseMessage);
        }
      }
      return chunkCredits;
    }

    const nodeOutputWithMessagesAndPause = nodeOutput as {
      messages?: Array<{
        content:
          | string
          | Array<{
              type: string;
              text?: string;
              functionCall?: { name: string; args: unknown };
            }>;
        constructor: { name: string };
        tool_calls?: Array<{ id: string; name: string; args: unknown }>;
      }>;
      is_paused?: boolean;
    };
    if (nodeOutputWithMessagesAndPause.messages) {
      for (const message of nodeOutputWithMessagesAndPause.messages) {
        // Handle content (text) first to maintain natural conversation order
        if (message.content) {
          this.logger.debug(
            `Handling message content: ${JSON.stringify(message.content)}`,
          );
          // Handle different types of content
          if (typeof message.content === 'string') {
            this.logger.debug(
              `Sending string content as message: ${message.content}`,
            );

            // Calculate cumulative elapsed time and credits
            const elapsedTime = startTime
              ? (Date.now() - startTime) / 1000
              : undefined;
            const totalCredits =
              cumulativeCreditsUsed !== undefined
                ? cumulativeCreditsUsed + chunkCredits
                : undefined;

            // Send as message event to maintain proper ordering
            // Add context metadata to the first agent message if context changed
            const contextMetadata = this.getContextMetadata(
              firstAgentMessageSent,
              contextChanged,
              currentContext,
              previousContext,
            );

            const agentMessage = this.createAgentMessage(
              authUserId,
              sessionId,
              agentType,
              message.content,
              chunkTokenUsage ?? undefined,
              chunkTokenUsage?.model,
              maxOutputTokens,
              elapsedTime,
              totalCredits,
              contextMetadata,
            );
            subscriber.next(
              JSON.stringify({ event: 'message', data: agentMessage }),
            );
            // Persist asynchronously without blocking the stream
            void this.persistMessage(agentMessage);
          } else if (Array.isArray(message.content)) {
            this.logger.debug(
              `Sending array content with ${message.content.length} items`,
            );
            // Handle array content (text and function calls)
            for (const contentItem of message.content) {
              const contentItemTyped = contentItem as {
                type: string;
                text?: string;
                functionCall?: { name: string; args: unknown };
              };
              this.logger.debug(
                `Processing content item: ${JSON.stringify(contentItemTyped)}`,
              );
              if (contentItemTyped.type === 'text' && contentItemTyped.text) {
                this.logger.debug(
                  `Sending text content as message: ${contentItemTyped.text}`,
                );
                // Calculate cumulative elapsed time and credits
                const elapsedTime = startTime
                  ? (Date.now() - startTime) / 1000
                  : undefined;
                const totalCredits =
                  cumulativeCreditsUsed !== undefined
                    ? cumulativeCreditsUsed + chunkCredits
                    : undefined;

                // Send text content as a message event for the initial response
                // Add context metadata to the first agent message if context changed
                const contextMetadata = this.getContextMetadata(
                  firstAgentMessageSent,
                  contextChanged,
                  currentContext,
                  previousContext,
                );

                const textMessage = this.createAgentMessage(
                  authUserId,
                  sessionId,
                  agentType,
                  contentItemTyped.text,
                  chunkTokenUsage ?? undefined,
                  chunkTokenUsage?.model,
                  maxOutputTokens,
                  elapsedTime,
                  totalCredits,
                  contextMetadata,
                );
                subscriber.next(
                  JSON.stringify({ event: 'message', data: textMessage }),
                );
                // Persist asynchronously without blocking the stream
                void this.persistMessage(textMessage);
              }
            }
          }
        }

        // Handle tool calls after content to maintain natural order
        if (message instanceof AIMessage && message.tool_calls?.length) {
          this.logger.debug(
            `Sending ${message.tool_calls.length} tool call(s)`,
          );
          // Calculate cumulative elapsed time and credits
          const elapsedTime = startTime
            ? (Date.now() - startTime) / 1000
            : undefined;
          const totalCredits =
            cumulativeCreditsUsed !== undefined
              ? cumulativeCreditsUsed + chunkCredits
              : undefined;

          for (const toolCall of message.tool_calls) {
            const toolCallMessage = this.createToolCallMessage(
              authUserId,
              sessionId,
              agentType,
              toolCall,
              elapsedTime,
              totalCredits,
            );
            subscriber.next(
              JSON.stringify({ event: 'message', data: toolCallMessage }),
            );
            // Persist asynchronously without blocking the stream
            void this.persistMessage(toolCallMessage);
          }
        }
      }
    }

    if (nodeOutputWithMessagesAndPause.is_paused) {
      subscriber.next(
        JSON.stringify({
          event: 'pause',
          data: { message: 'Waiting for user feedback.' },
        }),
      );
      await this.taskManagementService.pauseTask(taskId);
      await this.taskManagementService.saveGraphState(taskId, nodeOutput);
    }

    return chunkCredits;
  }

  private handleExecutorStreamChunk(
    chunk: StreamChunk,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    processedToolCalls: Set<string>,
    modelName?: string,
    startTime?: number,
    cumulativeCreditsUsed?: number,
  ) {
    if ('output' in chunk) {
      // Calculate cumulative elapsed time and credits
      const elapsedTime = startTime
        ? (Date.now() - startTime) / 1000
        : undefined;

      const agentMessage = this.createAgentMessage(
        authUserId,
        sessionId,
        agentType,
        chunk.output,
        undefined,
        modelName,
        undefined,
        elapsedTime,
        cumulativeCreditsUsed,
      );
      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: agentMessage,
        }),
      );
      void this.persistMessage(agentMessage);
      return;
    }

    if ('content' in chunk && chunk.content) {
      subscriber.next(
        JSON.stringify({
          event: 'token',
          data: { text: chunk.content },
        }),
      );
    }

    if ('intermediateSteps' in chunk && chunk.intermediateSteps.length > 0) {
      for (const step of chunk.intermediateSteps) {
        if (step.action && !processedToolCalls.has(step.action.toolCallId)) {
          processedToolCalls.add(step.action.toolCallId);

          // Calculate cumulative elapsed time and credits
          const elapsedTime = startTime
            ? (Date.now() - startTime) / 1000
            : undefined;

          const toolCallMessage = this.createToolCallMessage(
            authUserId,
            sessionId,
            agentType,
            {
              id: step.action.toolCallId,
              name: step.action.tool,
              args: step.action.toolInput,
            },
            elapsedTime,
            cumulativeCreditsUsed,
          );

          subscriber.next(
            JSON.stringify({
              event: 'message',
              data: toolCallMessage,
            }),
          );
          void this.persistMessage(toolCallMessage);

          if (step.observation) {
            let toolResultContent = step.observation;
            try {
              const parsedObservation: {
                uiAction?: UiActionDto;
                summary?: string;
              } = JSON.parse(step.observation) as {
                uiAction?: UiActionDto;
                summary?: string;
              };
              if (parsedObservation.uiAction) {
                subscriber.next(
                  JSON.stringify({
                    event: 'ui_action',
                    data: parsedObservation.uiAction,
                  }),
                );
                toolResultContent =
                  parsedObservation.summary ?? 'Tool execution complete.';
              }
            } catch {
              // Not a JSON object, treat as plain text
            }

            const toolResultMessage = this.createToolResultMessage(
              authUserId,
              sessionId,
              agentType,
              step.action.tool,
              toolResultContent,
              step.action.toolCallId,
              elapsedTime,
              cumulativeCreditsUsed,
            );

            subscriber.next(
              JSON.stringify({
                event: 'message',
                data: toolResultMessage,
              }),
            );
            void this.persistMessage(toolResultMessage);
          }
        }
      }
    }
  }

  private async persistMessage(message: AddChatMessageDto): Promise<void> {
    try {
      await this.chatService.addMessage(message);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to persist message: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Extracts token usage from a stream chunk.
   * Supports hierarchical agents (supervisor, coordinators, specialists).
   * @param nodeOutput The output from the graph node.
   * @param fallbackModelName A fallback model name if not found in metadata.
   * @returns TokenUsage object or null if no usage data is found.
   */
  private extractTokenUsageFromChunk(
    nodeOutput: Record<string, unknown>,
    fallbackModelName?: string,
  ): TokenUsage | null {
    const nodeOutputWithMessages = nodeOutput as {
      messages?: Array<{
        response_metadata?: {
          tokenUsage?: {
            promptTokens: number;
            completionTokens: number;
          };
          model_name?: string;
        };
        usage_metadata?: {
          input_tokens: number;
          output_tokens: number;
        };
        // Additional metadata for hierarchical agents
        additional_kwargs?: {
          usage?: {
            prompt_tokens: number;
            completion_tokens: number;
          };
        };
      }>;
    };

    if (
      !nodeOutputWithMessages.messages ||
      !nodeOutputWithMessages.messages.length
    ) {
      return null;
    }

    const lastMessage =
      nodeOutputWithMessages.messages[
        nodeOutputWithMessages.messages.length - 1
      ];
    let modelName = fallbackModelName || 'unknown';
    let promptTokens = 0;
    let completionTokens = 0;

    // Try response_metadata.tokenUsage (OpenAI format)
    if (lastMessage.response_metadata?.tokenUsage) {
      const usage = lastMessage.response_metadata.tokenUsage;
      promptTokens = usage.promptTokens || 0;
      completionTokens = usage.completionTokens || 0;
      modelName =
        lastMessage.response_metadata.model_name ||
        fallbackModelName ||
        'unknown';
      this.logger.debug(
        `Extracted token usage (response_metadata): prompt=${promptTokens}, completion=${completionTokens}, model=${modelName}`,
      );
    }
    // Try usage_metadata (Anthropic format)
    else if (lastMessage.usage_metadata) {
      const usage = lastMessage.usage_metadata;
      promptTokens = usage.input_tokens || 0;
      completionTokens = usage.output_tokens || 0;
      this.logger.debug(
        `Extracted token usage (usage_metadata): input=${promptTokens}, output=${completionTokens}, model=${modelName}`,
      );
    }
    // Try additional_kwargs.usage (alternative format)
    else if (lastMessage.additional_kwargs?.usage) {
      const usage = lastMessage.additional_kwargs.usage;
      promptTokens = usage.prompt_tokens || 0;
      completionTokens = usage.completion_tokens || 0;
      this.logger.debug(
        `Extracted token usage (additional_kwargs): prompt=${promptTokens}, completion=${completionTokens}, model=${modelName}`,
      );
    } else {
      return null;
    }

    if (promptTokens === 0 && completionTokens === 0) {
      return null;
    }

    return {
      model: modelName,
      promptTokens,
      completionTokens,
    };
  }

  /**
   * Trigger CV thumbnail generation after agent completes
   * Uses cooldown check to avoid excessive generation
   */
  private triggerCvThumbnailGeneration(
    authUserId: string,
    initialState: Record<string, unknown>,
    createdCvIds: Set<string>,
  ): void {
    try {
      // First, check for CVs created during execution
      if (createdCvIds.size > 0) {
        this.logger.log(
          `Triggering thumbnail generation for ${createdCvIds.size} newly created CV(s)`,
        );
        for (const cvId of createdCvIds) {
          this.logger.log(
            `Triggering thumbnail generation for newly created CV ${cvId}`,
          );
          // Use cooldown check for agent-triggered generation
          this.cvService.generateCvThumbnailIfNeeded(authUserId, cvId);
        }
        return;
      }

      // Fallback: Extract cvId from initial state context if present (for editing existing CVs)
      const stateWithContext = initialState as { context?: { cv_id?: string } };
      const cvId = stateWithContext.context?.cv_id;

      if (cvId) {
        this.logger.log(
          `Triggering thumbnail generation for edited CV ${cvId} after agent completion`,
        );
        // Use cooldown check for agent-triggered generation
        this.cvService.generateCvThumbnailIfNeeded(authUserId, cvId);
      }
    } catch (error) {
      // Don't fail the agent execution if thumbnail generation fails
      this.logger.error(
        `Failed to trigger thumbnail generation: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Upload a file to cloud storage for chat attachments
   * @param fileBuffer - The file buffer to upload
   * @param storageKey - The storage path/key for the file
   * @param contentType - The MIME type of the file
   * @returns The uploaded file response with path and URL
   */
  async uploadFileToStorage(
    fileBuffer: Buffer,
    storageKey: string,
    contentType: string,
  ): Promise<UploadedFileResponse> {
    this.logger.log(`Uploading file to storage: ${storageKey}`);
    return await this.storageService.upload(
      fileBuffer,
      storageKey,
      contentType,
    );
  }

  /**
   * Get a signed download URL for a chat attachment
   * @param storageKey - The storage path/key of the file
   * @returns A signed URL for downloading the file
   */
  async getAttachmentDownloadUrl(storageKey: string): Promise<string> {
    this.logger.log(`Getting download URL for: ${storageKey}`);
    return await this.storageService.getDownloadUrl(storageKey);
  }

  /**
   * Handle file upload for chat attachments
   * Creates a unique storage key, uploads the file, and returns attachment metadata
   * @param file - The uploaded file from multer
   * @param sanitizedUserId - The sanitized Auth0 user ID (safe for file paths)
   * @param sessionId - The chat session ID
   * @returns Attachment metadata or null if upload fails
   */
  async handleChatAttachment(
    file: Express.Multer.File,
    sanitizedUserId: string,
    sessionId: string,
  ): Promise<{
    type: 'image' | 'pdf';
    filename: string;
    mimeType: string;
    storageKey: string;
    size: number;
  } | null> {
    const messageId = randomUUID();
    const sanitizedFilename = sanitizeFilename(file.originalname);
    const storageKey = `${CHAT_ATTACHMENTS_PREFIX}/${sanitizedUserId}/${sessionId}/${messageId}/${sanitizedFilename}`;

    try {
      const uploadResult = await this.uploadFileToStorage(
        file.buffer,
        storageKey,
        file.mimetype,
      );

      // Normalize path separators for consistency (always use forward slashes)
      const normalizedPath = uploadResult.path.replace(/\\/g, '/');

      const attachmentMetadata = {
        type: file.mimetype.startsWith('image/')
          ? ('image' as const)
          : ('pdf' as const),
        filename: file.originalname,
        mimeType: file.mimetype,
        storageKey: normalizedPath,
        size: file.size,
      };

      this.logger.log(
        `Uploaded file ${file.originalname} to storage: ${normalizedPath}`,
      );

      return attachmentMetadata;
    } catch (error) {
      this.logger.error(
        `Failed to upload file to storage: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  /**
   * Track hierarchical agent execution by detecting coordinator and specialist invocations
   * @param nodeOutput - The output from the graph node
   * @param nodeName - The name of the node being executed
   * @param agentType - The type of agent (supervisor, coordinator, specialist)
   */
  private trackHierarchicalExecution(
    nodeOutput: Record<string, unknown>,
    nodeName: string,
    agentType: string,
  ): void {
    const state = nodeOutput as AgentState;

    // Track active coordinator and specialist from state
    if (state.active_coordinator) {
      this.logger.debug(
        `Active coordinator: ${state.active_coordinator} (node: ${nodeName})`,
      );
    }

    if (state.active_specialist) {
      this.logger.debug(
        `Active specialist: ${state.active_specialist} (node: ${nodeName})`,
      );
    }

    // Detect coordinator/specialist tool invocations from messages
    const messages = state.messages || [];
    const lastMessage = messages[messages.length - 1];

    if (lastMessage && 'tool_calls' in lastMessage) {
      const toolCalls = (
        lastMessage as { tool_calls?: Array<{ name: string }> }
      ).tool_calls;
      if (toolCalls && toolCalls.length > 0) {
        for (const toolCall of toolCalls) {
          // Detect coordinator tools
          if (
            toolCall.name === 'document_coordinator' ||
            toolCall.name === 'profiling_coordinator'
          ) {
            this.logger.log(
              `Hierarchical execution: ${agentType} → ${toolCall.name} (tier: coordinator, node: ${nodeName})`,
            );
          }

          // Detect specialist tools
          if (
            toolCall.name.endsWith('_specialist') ||
            toolCall.name.includes('specialist')
          ) {
            this.logger.log(
              `Hierarchical execution: ${agentType} → ${toolCall.name} (tier: specialist, node: ${nodeName})`,
            );
          }
        }
      }
    }
  }

  /**
   * Log hierarchical state tracking information
   * @param state - The agent state
   */
  private logHierarchicalState(state: AgentState): void {
    // Log hierarchy history if present
    if (state.hierarchy_history && state.hierarchy_history.length > 0) {
      const recentHistory = state.hierarchy_history.slice(-5); // Last 5 entries
      const historyStr = recentHistory
        .map((entry) => `${entry.tier}:${entry.agent}:${entry.action}`)
        .join(' → ');
      this.logger.debug(
        `Hierarchy history (recent ${recentHistory.length} entries): ${historyStr}`,
      );
    }

    // Log workflow progress if present
    if (state.workflow_plan && state.workflow_plan.length > 0) {
      const currentStep = state.current_step || 0;
      const totalSteps = state.workflow_plan.length;
      const currentWorkflowStep = state.workflow_plan[currentStep];

      if (currentWorkflowStep) {
        this.logger.debug(
          `Workflow progress: ${currentStep + 1}/${totalSteps} - ${currentWorkflowStep.tier}:${currentWorkflowStep.agent} (${currentWorkflowStep.task}) [${currentWorkflowStep.status}]`,
        );
      } else {
        this.logger.debug(
          `Workflow progress: ${currentStep + 1}/${totalSteps}`,
        );
      }
    }
  }

  /**
   * Track and emit shared artifacts updates
   * @param state - The agent state
   * @param subscriber - The stream subscriber
   */
  private trackSharedArtifacts(
    state: AgentState,
    subscriber: ReplaySubject<string>,
  ): void {
    if (
      state.shared_artifacts &&
      Object.keys(state.shared_artifacts).length > 0
    ) {
      const artifactKeys = Object.keys(state.shared_artifacts);
      this.logger.debug(`Shared artifacts updated: ${artifactKeys.join(', ')}`);

      // Emit artifacts as a separate event for frontend tracking
      subscriber.next(
        JSON.stringify({
          event: 'artifacts',
          data: {
            artifacts: state.shared_artifacts,
          },
        }),
      );
    }
  }

  /**
   * Extract hierarchical context from agent state for billing and tracking
   * @param state - The agent state
   * @param nodeName - The name of the node being executed
   * @param agentType - The type of agent
   * @returns Hierarchical context information
   */
  private extractHierarchicalContext(
    state: AgentState,
    nodeName: string,
    agentType: string,
  ): {
    tier: 'supervisor' | 'coordinator' | 'specialist' | 'unknown';
    activeCoordinator?: string;
    activeSpecialist?: string;
  } {
    // Determine tier based on agent type and state
    let tier: 'supervisor' | 'coordinator' | 'specialist' | 'unknown' =
      'unknown';

    if (agentType === 'supervisor' || agentType === 'multi-agent') {
      tier = 'supervisor';
    } else if (agentType.includes('coordinator') || state.active_coordinator) {
      tier = 'coordinator';
    } else if (agentType.includes('specialist') || state.active_specialist) {
      tier = 'specialist';
    }

    // Override tier detection based on node name patterns
    if (nodeName.includes('coordinator')) {
      tier = 'coordinator';
    } else if (nodeName.includes('specialist')) {
      tier = 'specialist';
    }

    return {
      tier,
      activeCoordinator: state.active_coordinator,
      activeSpecialist: state.active_specialist,
    };
  }
}
