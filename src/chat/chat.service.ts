import {
  Injectable,
  InternalServerErrorException,
  Logger,
  HttpException,
} from '@nestjs/common';
import { Result, success, failure } from '../common/types/result.type';
import { PrismaService } from '../database/prisma.service';
import { ChatHistory, ChatRole, Prisma } from '@prisma/client';
import { AddChatMessageDto } from './dto/add-chat-message.dto';
import { SessionSummaryDto } from './dto/session-summary.dto';
import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';

interface ToolCallMetadata {
  tool_name: string;
  tool_input: Record<string, unknown>;
  tool_call_id: string;
}

interface ToolResultMetadata {
  tool_call_id: string;
  tool_output: string | Record<string, unknown> | Array<unknown>;
  tool_name?: string;
  is_error?: boolean;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(private readonly prisma: PrismaService) {}

  async addMessage(
    data: AddChatMessageDto,
  ): Promise<Result<ChatHistory, HttpException>> {
    try {
      const chatMessage = await this.prisma.chatHistory.create({
        data: {
          auth0_user_id: data.auth0_user_id,
          session_id: data.session_id,
          role: data.role,
          content: data.content,
          agent_type: data.agent_type,
          metadata: (data.metadata as Prisma.InputJsonValue) || undefined,
        },
      });
      return success(chatMessage);
    } catch (e: unknown) {
      const error = e as Error;
      this.logger.error(
        `Failed to add chat message for session ${data.session_id}: ${error.message}`,
        error.stack,
      );
      return failure(
        new InternalServerErrorException('Could not save chat message.'),
      );
    }
  }

  async getMessages(
    auth0_user_id: string,
    sessionId: string,
    limit?: number,
    beforeTimestamp?: Date,
  ): Promise<Result<ChatHistory[], HttpException>> {
    try {
      const messages = await this.prisma.chatHistory.findMany({
        where: {
          auth0_user_id: auth0_user_id,
          session_id: sessionId,
          timestamp: beforeTimestamp ? { lt: beforeTimestamp } : undefined,
        },
        orderBy: {
          timestamp: 'asc',
        },
        take: limit,
      });
      return success(messages);
    } catch (e: unknown) {
      const error = e as Error;
      this.logger.error(
        `Failed to get messages for session ${sessionId}: ${error.message}`,
        error.stack,
      );
      return failure(
        new InternalServerErrorException('Could not retrieve chat messages.'),
      );
    }
  }

  async getFormattedHistoryForAgent(
    auth0_user_id: string,
    sessionId: string,
    limit = 20,
  ): Promise<Result<BaseMessage[], HttpException>> {
    const messagesResult = await this.getMessages(
      auth0_user_id,
      sessionId,
      limit,
    );
    if (!messagesResult.success) {
      return messagesResult;
    }
    const messages = messagesResult.data;
    const reversedMessages = messages.reverse();

    const formattedMessages: BaseMessage[] = [];

    for (const msg of reversedMessages) {
      switch (msg.role) {
        case ChatRole.USER:
          formattedMessages.push(new HumanMessage({ content: msg.content }));
          break;
        case ChatRole.SYSTEM:
          formattedMessages.push(new SystemMessage({ content: msg.content }));
          break;
        case ChatRole.AGENT:
          formattedMessages.push(new AIMessage({ content: msg.content }));
          break;
        case ChatRole.TOOL_CALL:
          if (
            msg.metadata &&
            typeof msg.metadata === 'object' &&
            !Array.isArray(msg.metadata)
          ) {
            const toolCallMetadata =
              msg.metadata as unknown as ToolCallMetadata;
            if (
              toolCallMetadata.tool_name &&
              toolCallMetadata.tool_input &&
              toolCallMetadata.tool_call_id
            ) {
              formattedMessages.push(
                new AIMessage({
                  content: msg.content || '',
                  tool_calls: [
                    {
                      name: toolCallMetadata.tool_name,
                      args: toolCallMetadata.tool_input,
                      id: toolCallMetadata.tool_call_id,
                    },
                  ],
                }),
              );
            } else {
              this.logger.warn(
                `TOOL_CALL message for session ${sessionId} (ID: ${msg.id}) has incomplete metadata.`,
              );
              formattedMessages.push(
                new AIMessage({
                  content: msg.content || 'Tool call with malformed metadata',
                }),
              );
            }
          } else {
            this.logger.warn(
              `TOOL_CALL message for session ${sessionId} (ID: ${msg.id}) is missing metadata.`,
            );
            formattedMessages.push(
              new AIMessage({
                content: msg.content || 'Tool call without metadata',
              }),
            );
          }
          break;
        case ChatRole.TOOL_RESULT:
          if (
            msg.metadata &&
            typeof msg.metadata === 'object' &&
            !Array.isArray(msg.metadata)
          ) {
            const toolResultMetadata =
              msg.metadata as unknown as ToolResultMetadata;
            if (toolResultMetadata.tool_call_id) {
              const toolOutput =
                typeof toolResultMetadata.tool_output === 'string'
                  ? toolResultMetadata.tool_output
                  : JSON.stringify(toolResultMetadata.tool_output);

              formattedMessages.push(
                new ToolMessage({
                  content: toolOutput,
                  tool_call_id: toolResultMetadata.tool_call_id,
                  additional_kwargs: toolResultMetadata.tool_name
                    ? { name: toolResultMetadata.tool_name }
                    : {},
                }),
              );
            } else {
              this.logger.warn(
                `TOOL_RESULT message for session ${sessionId} (ID: ${msg.id}) is missing tool_call_id in metadata.`,
              );
              formattedMessages.push(
                new AIMessage({
                  content: msg.content || 'Tool result with malformed metadata',
                }),
              );
            }
          } else {
            this.logger.warn(
              `TOOL_RESULT message for session ${sessionId} (ID: ${msg.id}) is missing metadata.`,
            );
            formattedMessages.push(
              new AIMessage({
                content: msg.content || 'Tool result without metadata',
              }),
            );
          }
          break;
        default: {
          // Ensure msg.role is treated as a string for the template literal
          const roleString = String(msg.role);
          this.logger.warn(
            `Unknown chat role "${roleString}" encountered for message ID ${msg.id}`,
          );
          break;
        }
      }
    }
    return success(formattedMessages);
  }

  async getSessionsForUser(
    auth0_user_id: string,
  ): Promise<Result<SessionSummaryDto[], HttpException>> {
    try {
      const sessionsData = await this.prisma.chatHistory.groupBy({
        by: ['session_id'],
        where: {
          auth0_user_id: auth0_user_id,
        },
        _min: {
          timestamp: true,
          content: true,
        },
        _max: {
          timestamp: true,
        },
        _count: {
          id: true,
        },
        orderBy: {
          _max: {
            timestamp: 'desc',
          },
        },
      });

      if (!sessionsData || sessionsData.length === 0) {
        return success([]);
      }

      // Fetch the actual first message content for a better preview
      const sessionSummaries: SessionSummaryDto[] = await Promise.all(
        sessionsData.map(async (session) => {
          let titlePreview = 'Chat session';
          if (session._min.timestamp) {
            const firstMessage = await this.prisma.chatHistory.findFirst({
              where: {
                session_id: session.session_id,
                auth0_user_id: auth0_user_id,
              },
              orderBy: {
                timestamp: 'asc',
              },
            });
            if (firstMessage && firstMessage.content) {
              titlePreview =
                firstMessage.content.substring(0, 50) +
                (firstMessage.content.length > 50 ? '...' : '');
            }
          }

          return {
            id: session.session_id,
            titlePreview: titlePreview,
            lastActivity: session._max.timestamp || new Date(),
            messageCount: session._count.id,
          };
        }),
      );

      return success(sessionSummaries);
    } catch (e: unknown) {
      const error = e as Error;
      this.logger.error(
        `Failed to get sessions for user ${auth0_user_id}: ${error.message}`,
        error.stack,
      );
      return failure(
        new InternalServerErrorException('Could not retrieve chat sessions.'),
      );
    }
  }
}
