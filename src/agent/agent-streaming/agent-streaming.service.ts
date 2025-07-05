import { Injectable, Logger } from '@nestjs/common';
import { Subscriber } from 'rxjs';
import { ChatService } from 'src/chat/chat.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { ChatRole } from '@prisma/client';
import { Runnable } from '@langchain/core/runnables';

@Injectable()
export class AgentStreamingService {
  private readonly logger = new Logger(AgentStreamingService.name);

  constructor(private readonly chatService: ChatService) {}

  async executeAndStream(
    subscriber: Subscriber<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    agentExecutor: Runnable,
    initialState: Record<string, unknown>,
  ) {
    this.logger.log(
      `Executing and streaming agent executor ${agentType} for user ${authUserId} in session ${sessionId}.`,
    );

    const toolCalls: any[] = [];
    const persistedMessages: any[] = [];
    const processedToolCalls = new Set<string>();

    try {
      // Build the input for AgentExecutor
      const agentInput = {
        input: initialState.input,
        chat_history: initialState.messages || [],
      };

      this.logger.debug(`Agent input: ${JSON.stringify(agentInput)}`);

      // Stream the agent execution
      const stream = await agentExecutor.stream(agentInput);

      for await (const chunk of stream) {
        this.logger.debug(`--- STREAM CHUNK ---`);
        this.logger.debug(JSON.stringify(chunk, null, 2));
        this.logger.debug('--------------------');

        // If this is the final output chunk, we only care about the 'output'
        // because 'intermediateSteps' will be a full recap of what we've already processed.
        if (chunk.output) {
          const agentMessage = {
            role: ChatRole.AGENT,
            content: chunk.output,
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
          // We are done with this chunk, as it's the final one.
          continue;
        }

        // For streaming content tokens (not part of a tool call)
        if (chunk.content) {
          subscriber.next(
            JSON.stringify({
              event: 'token',
              data: { text: chunk.content },
            }),
          );
        }

        // Process intermediate steps as they come, before the final output
        if (chunk.intermediateSteps && chunk.intermediateSteps.length > 0) {
          for (const step of chunk.intermediateSteps) {
            if (
              step.action &&
              !processedToolCalls.has(step.action.toolCallId)
            ) {
              processedToolCalls.add(step.action.toolCallId);
              // Tool call message
              const toolCallMessage = {
                role: ChatRole.TOOL_CALL,
                content: `🔧 Using tool: ${step.action.tool}`,
                tool_call: {
                  id: step.action.toolCallId,
                  name: step.action.tool,
                  args: step.action.toolInput,
                },
                metadata: {
                  type: 'tool_call',
                  tool_name: step.action.tool,
                  tool_input: step.action.toolInput,
                },
              };

              subscriber.next(
                JSON.stringify({
                  event: 'message',
                  data: toolCallMessage,
                }),
              );
              persistedMessages.push(toolCallMessage);
              toolCalls.push(step.action);

              if (step.observation) {
                // Tool result message
                let toolResultContent = step.observation;
                try {
                  const parsedObservation = JSON.parse(step.observation);
                  if (parsedObservation.uiAction) {
                    subscriber.next(
                      JSON.stringify({
                        event: 'ui_action',
                        data: parsedObservation.uiAction,
                      }),
                    );
                    toolResultContent =
                      parsedObservation.summary || 'Tool execution complete.';
                  }
                } catch (e) {
                  // Not a JSON object, treat as plain text
                }

                const toolResultMessage = {
                  role: ChatRole.TOOL_RESULT,
                  content: `Result from: ${step.action?.tool}`,
                  tool_call_id: step.action?.toolCallId,
                  metadata: {
                    type: 'tool_result',
                    tool_name: step.action?.tool,
                    tool_output: toolResultContent,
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
    } finally {
      this.logger.log('Stream finished. Persisting messages to database.');

      // Persist all messages (tool calls, tool results, and agent responses) to database
      for (const message of persistedMessages) {
        try {
          await this.chatService.addMessage({
            auth0_user_id: authUserId,
            session_id: sessionId,
            role: message.role,
            content: message.content,
            agent_type: agentType,
            metadata: {
              ...message.metadata,
              tool_call: message.tool_call,
              tool_call_id: message.tool_call_id,
            },
          });
        } catch (error) {
          this.logger.error('Failed to persist message:', error);
        }
      }

      subscriber.next(
        JSON.stringify({ event: 'end', data: { status: 'COMPLETE' } }),
      );
      subscriber.complete();
    }
  }
}
