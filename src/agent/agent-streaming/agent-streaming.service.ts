import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { ChatService } from 'src/chat/chat.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { ChatRole } from '@prisma/client';
import { Runnable } from '@langchain/core/runnables';
import { StreamChunk } from '../types/agent-stream.types';
import { AddChatMessageDto } from 'src/chat/dto/add-chat-message.dto';

@Injectable()
export class AgentStreamingService {
  constructor(
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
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
  ) {
    this.logger.log(
      `Executing and streaming agent executor ${agentType} for user ${authUserId} in session ${sessionId}.`,
    );

    const persistedMessages: AddChatMessageDto[] = [];
    const processedToolCalls = new Set<string>();

    try {
      const agentInput = {
        input: initialState.input,
        chat_history: initialState.messages || [],
        ...(typeof initialState.context === 'object' &&
        initialState.context !== null
          ? initialState.context
          : {}),
      };

      this.logger.debug({ message: 'Agent Input:', agentInput });
      this.logger.debug({ message: 'Signal:', signal });

      const stream = await agentExecutor.stream(agentInput, { signal });

      for await (const chunk of stream as AsyncIterable<StreamChunk>) {
        this.logger.debug({ message: '--- STREAM CHUNK ---', chunk });
        this.logger.debug('--------------------');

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
          continue;
        }

        if ('content' in chunk && chunk.content) {
          subscriber.next(
            JSON.stringify({
              event: 'token',
              data: { text: chunk.content },
            }),
          );
        }

        if (
          'intermediateSteps' in chunk &&
          chunk.intermediateSteps.length > 0
        ) {
          for (const step of chunk.intermediateSteps) {
            if (
              step.action &&
              !processedToolCalls.has(step.action.toolCallId)
            ) {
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
                    uiAction?: unknown;
                    summary?: string;
                  } = JSON.parse(step.observation) as {
                    uiAction?: unknown;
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
    } catch (error) {
      if (error instanceof Error && error.message.includes('AbortError')) {
        this.logger.log('Stream aborted by user cancellation.');
      } else {
        const errorMessage = getErrorMessage(error, 'Agent stream failed');
        this.logger.error(
          errorMessage,
          error instanceof Error ? error.stack : '',
        );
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
        } catch (error) {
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
}
