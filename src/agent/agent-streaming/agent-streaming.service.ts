import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { ChatService } from 'src/chat/chat.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { ChatRole } from '@prisma/client';
import { Runnable } from '@langchain/core/runnables';
import { StreamChunk } from '../types/agent-stream.types';
import { AddChatMessageDto } from 'src/chat/dto/add-chat-message.dto';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { AIMessage } from '@langchain/core/messages';
import { AgentStateDebuggerService } from '../services/agent-state-debugger.service';
import { AgentState } from '../types/agent-state';
import { UiActionDto } from '../dto/ui-action.dto';

@Injectable()
export class AgentStreamingService {
  constructor(
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
    private readonly taskManagementService: TaskManagementService,
    private readonly agentStateDebuggerService: AgentStateDebuggerService,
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
  ) {
    this.logger.log(
      `Executing and streaming agent ${agentType} for user ${authUserId} in session ${sessionId}.`,
    );

    const persistedMessages: AddChatMessageDto[] = [];
    const processedToolCalls = new Set<string>();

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
          await this.handleGraphStreamChunk(
            chunk,
            subscriber,
            authUserId,
            sessionId,
            agentType,
            persistedMessages,
            taskId,
          );
        } else {
          this.handleExecutorStreamChunk(
            chunk as unknown as StreamChunk,
            subscriber,
            authUserId,
            sessionId,
            agentType,
            persistedMessages,
            processedToolCalls,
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
      this.logger.log('Stream finished. Persisting messages to database.');

      for (const message of persistedMessages) {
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

      subscriber.next(
        JSON.stringify({ event: 'end', data: { status: 'COMPLETE' } }),
      );
      subscriber.complete();
    }
  }

  private async handleGraphStreamChunk(
    chunk: Record<string, unknown>,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    persistedMessages: AddChatMessageDto[],
    taskId: string,
  ) {
    const nodeName = Object.keys(chunk)[0];
    this.logger.debug(`nodeName: ${nodeName}`);
    const nodeOutput = chunk[nodeName] as Record<string, unknown>;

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
      const agentMessage: AddChatMessageDto = {
        auth0_user_id: authUserId,
        session_id: sessionId,
        role: ChatRole.AGENT,
        content: finalMessage,
        agent_type: agentType,
        metadata: { type: 'agent_response', agent_type: agentType },
      };
      subscriber.next(JSON.stringify({ event: 'message', data: agentMessage }));
      persistedMessages.push(agentMessage);
      return;
    }

    // Handle tool responses (from tool node execution)
    const nodeOutputWithToolMessages = nodeOutput as {
      messages?: Array<{ content: string; constructor: { name: string } }>;
    };
    if (nodeName === 'tools' && nodeOutputWithToolMessages.messages) {
      this.logger.debug(
        `Processing tools node with ${nodeOutputWithToolMessages.messages.length} messages`,
      );
      for (const message of nodeOutputWithToolMessages.messages) {
        const messageTyped = message as {
          constructor: { name: string };
          content: string;
        };
        this.logger.debug(
          `Tool message type: ${messageTyped.constructor.name}, content: ${JSON.stringify(messageTyped.content)}`,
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

          // Handle tool response as a message
          const toolResponseMessage: AddChatMessageDto = {
            auth0_user_id: authUserId,
            session_id: sessionId,
            role: ChatRole.TOOL_RESULT,
            content: toolResultContent,
            agent_type: agentType,
            metadata: {
              type: 'tool_result',
              content: toolResultContent,
            },
          };
          subscriber.next(
            JSON.stringify({ event: 'message', data: toolResponseMessage }),
          );
          persistedMessages.push(toolResponseMessage);
        }
      }
      return;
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
        // Handle tool calls first
        if (message instanceof AIMessage && message.tool_calls?.length) {
          for (const toolCall of message.tool_calls) {
            const toolCallMessage: AddChatMessageDto = {
              auth0_user_id: authUserId,
              session_id: sessionId,
              role: ChatRole.TOOL_CALL,
              content: `🔧 Using tool: ${toolCall.name}`,
              agent_type: agentType,
              metadata: {
                type: 'tool_call',
                tool_name: toolCall.name,
                tool_input: toolCall.args,
                tool_call_id: toolCall.id,
                tool_call: toolCall,
              },
            };
            subscriber.next(
              JSON.stringify({ event: 'message', data: toolCallMessage }),
            );
            persistedMessages.push(toolCallMessage);
          }
        }

        // Handle content (text)
        if (message.content) {
          this.logger.debug(
            `Handling message content: ${JSON.stringify(message.content)}`,
          );
          // Handle different types of content
          if (typeof message.content === 'string') {
            this.logger.debug(
              `Sending string content as token: ${message.content}`,
            );
            subscriber.next(
              JSON.stringify({
                event: 'token',
                data: { text: message.content },
              }),
            );

            // Also save the agent message to database
            const agentMessage: AddChatMessageDto = {
              auth0_user_id: authUserId,
              session_id: sessionId,
              role: ChatRole.AGENT,
              content: message.content,
              agent_type: agentType,
              metadata: {
                type: 'agent_response',
                agent_type: agentType,
              },
            };
            persistedMessages.push(agentMessage);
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
                // Send text content as a message event for the initial response
                const textMessage: AddChatMessageDto = {
                  auth0_user_id: authUserId,
                  session_id: sessionId,
                  role: ChatRole.AGENT,
                  content: contentItemTyped.text,
                  agent_type: agentType,
                  metadata: {
                    type: 'agent_response',
                    agent_type: agentType,
                  },
                };
                subscriber.next(
                  JSON.stringify({ event: 'message', data: textMessage }),
                );
                persistedMessages.push(textMessage);
              } else if (contentItemTyped.functionCall) {
                // Handle functionCall type
                this.logger.debug(
                  `Sending functionCall as tool call: ${contentItemTyped.functionCall.name}`,
                );
                const toolCallMessage: AddChatMessageDto = {
                  auth0_user_id: authUserId,
                  session_id: sessionId,
                  role: ChatRole.TOOL_CALL,
                  content: `🔧 Using tool: ${contentItemTyped.functionCall.name}`,
                  agent_type: agentType,
                  metadata: {
                    type: 'tool_call',
                    tool_name: contentItemTyped.functionCall.name,
                    tool_input: contentItemTyped.functionCall.args,
                  },
                };
                subscriber.next(
                  JSON.stringify({ event: 'message', data: toolCallMessage }),
                );
                persistedMessages.push(toolCallMessage);
              }
            }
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
  }

  private handleExecutorStreamChunk(
    chunk: StreamChunk,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    persistedMessages: AddChatMessageDto[],
    processedToolCalls: Set<string>,
  ) {
    if ('output' in chunk) {
      const agentMessage: AddChatMessageDto = {
        auth0_user_id: authUserId,
        session_id: sessionId,
        role: ChatRole.AGENT,
        content: chunk.output,
        agent_type: agentType,
        metadata: {
          type: 'agent_response',
          agent_type: agentType,
        },
      };
      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: agentMessage,
        }),
      );
      persistedMessages.push(agentMessage);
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

          const toolCallMessage: AddChatMessageDto = {
            auth0_user_id: authUserId,
            session_id: sessionId,
            role: ChatRole.TOOL_CALL,
            content: `🔧 Using tool: ${step.action.tool}`,
            agent_type: agentType,
            metadata: {
              type: 'tool_call',
              tool_name: step.action.tool,
              tool_input: step.action.toolInput,
              tool_call_id: step.action.toolCallId,
              tool_call: {
                id: step.action.toolCallId,
                name: step.action.tool,
                args: step.action.toolInput,
              },
            },
          };

          subscriber.next(
            JSON.stringify({
              event: 'message',
              data: toolCallMessage,
            }),
          );
          persistedMessages.push(toolCallMessage);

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

            const toolResultMessage: AddChatMessageDto = {
              auth0_user_id: authUserId,
              session_id: sessionId,
              role: ChatRole.TOOL_RESULT,
              content: `Result from: ${step.action.tool}`,
              agent_type: agentType,
              metadata: {
                type: 'tool_result',
                tool_name: step.action.tool,
                tool_output: toolResultContent,
                tool_call_id: step.action.toolCallId,
              },
            };

            subscriber.next(
              JSON.stringify({
                event: 'message',
                data: toolResultMessage,
              }),
            );
            persistedMessages.push(toolResultMessage);
          }
        }
      }
    }
  }
}
