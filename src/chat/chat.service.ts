import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  HttpException,
} from '@nestjs/common';
import { Result, success, failure } from '../common/types/result.type';
import { PrismaService } from '../database/prisma.service';
import { ChatHistory, ChatRole, Prisma } from '@prisma/client';
import { AddChatMessageDto } from './dto/add-chat-message.dto';
import { SessionSummaryDto } from './dto/session-summary.dto';
import { ChatMessageDto } from './dto/chat-message.dto';
import { mapChatHistoryToDto } from './utils/chat-message-mapper';
import { ActiveContext } from './interfaces/active-context.interface';
import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { LoggerService } from 'src/logger/logger.service';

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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isToolCallMetadata(metadata: unknown): metadata is ToolCallMetadata {
  if (!isObject(metadata)) return false;
  return (
    'tool_name' in metadata &&
    typeof metadata.tool_name === 'string' &&
    'tool_input' in metadata &&
    isObject(metadata.tool_input) &&
    'tool_call_id' in metadata &&
    typeof metadata.tool_call_id === 'string'
  );
}

function isToolResultMetadata(
  metadata: unknown,
): metadata is ToolResultMetadata {
  if (!isObject(metadata)) return false;
  return (
    'tool_call_id' in metadata &&
    typeof metadata.tool_call_id === 'string' &&
    'tool_output' in metadata
  );
}

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async addMessage(
    data: AddChatMessageDto,
  ): Promise<Result<ChatMessageDto, HttpException>> {
    try {
      const chatMessageEntity = await this.prisma.chatHistory.create({
        data: {
          auth0_user_id: data.auth0_user_id,
          session_id: data.session_id,
          role: data.role,
          content: data.content,
          agent_type: data.agent_type,
          metadata: (data.metadata as Prisma.InputJsonValue) || undefined,
          elapsed_time: data.elapsed_time,
          credits_used: data.credits_used,
        },
      });
      return success(mapChatHistoryToDto(chatMessageEntity));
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
    limit = 50,
  ): Promise<Result<BaseMessage[], HttpException>> {
    const messagesResult = await this.getMessages(
      auth0_user_id,
      sessionId,
      limit,
    );
    if (!messagesResult.success) {
      return messagesResult;
    }
    const messages = messagesResult.data; // Already sorted by timestamp asc
    const formattedMessages: BaseMessage[] = [];
    let i = 0;
    while (i < messages.length) {
      const msg = messages[i];
      this.logger.debug(`[getFormattedHistoryForAgent] ChatRole: ${msg.role}`);
      this.logger.debug({
        message: '[getFormattedHistoryForAgent] Message:',
        msg,
      });
      switch (msg.role) {
        case ChatRole.USER:
          formattedMessages.push(new HumanMessage({ content: msg.content }));
          i++;
          break;
        case ChatRole.SYSTEM:
          formattedMessages.push(new SystemMessage({ content: msg.content }));
          i++;
          break;
        case ChatRole.AGENT:
          formattedMessages.push(new AIMessage({ content: msg.content }));
          i++;
          break;
        case ChatRole.TOOL_CALL: {
          const toolCallMsg = msg;
          const toolResultMsg = messages[i + 1];

          if (
            toolResultMsg &&
            toolResultMsg.role === ChatRole.TOOL_RESULT &&
            isToolCallMetadata(toolCallMsg.metadata) &&
            isToolResultMetadata(toolResultMsg.metadata) &&
            toolCallMsg.metadata.tool_call_id ===
              toolResultMsg.metadata.tool_call_id
          ) {
            const toolCallMetadata = toolCallMsg.metadata;
            const toolResultMetadata = toolResultMsg.metadata;

            if (toolCallMetadata.tool_name) {
              // Add the AI message that made the tool call
              formattedMessages.push(
                new AIMessage({
                  content: toolCallMsg.content || '',
                  tool_calls: [
                    {
                      name: toolCallMetadata.tool_name,
                      args: toolCallMetadata.tool_input,
                      id: toolCallMetadata.tool_call_id,
                    },
                  ],
                }),
              );

              // Add the corresponding tool result
              const toolOutput =
                typeof toolResultMetadata.tool_output === 'string'
                  ? toolResultMetadata.tool_output
                  : JSON.stringify(toolResultMetadata.tool_output);

              formattedMessages.push(
                new ToolMessage({
                  content: toolOutput,
                  tool_call_id: toolResultMetadata.tool_call_id,
                  name: toolCallMetadata.tool_name,
                }),
              );
            } else {
              this.logger.warn(
                `Incomplete metadata for paired TOOL_CALL/TOOL_RESULT. Call ID: ${toolCallMsg.id}, Result ID: ${toolResultMsg.id}`,
              );
            }
            i += 2; // Move past both the call and the result
          } else {
            this.logger.warn(
              `Found an orphaned TOOL_CALL message (ID: ${toolCallMsg.id}) without a matching result. Skipping it.`,
            );
            i++; // Skip the orphaned tool call
          }
          break;
        }
        case ChatRole.TOOL_RESULT:
          // This should be handled by the TOOL_CALL case. If we see it here, it's an orphan.
          this.logger.warn(
            `Found an orphaned TOOL_RESULT message (ID: ${msg.id}). Skipping it.`,
          );
          i++;
          break;
        default: {
          const roleString = String(msg.role);
          this.logger.warn(
            `Unknown chat role "${roleString}" encountered for message ID ${msg.id}`,
          );
          i++;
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
      // Step 1: Get all session IDs from chat history
      const allSessionIds = (
        await this.prisma.chatHistory.findMany({
          where: { auth0_user_id },
          distinct: ['session_id'],
          select: { session_id: true },
        })
      ).map((s) => s.session_id);

      // Step 2: Get all child session IDs from the ChatSession table
      const childSessionIds = new Set(
        (
          await this.prisma.chatSession.findMany({
            where: {
              auth0_user_id,
              parent_session_id: { not: null },
            },
            select: { id: true },
          })
        ).map((s) => s.id),
      );

      // Step 3: Filter out child sessions to get root sessions
      const rootSessionIds = allSessionIds.filter(
        (id) => !childSessionIds.has(id),
      );

      if (rootSessionIds.length === 0) {
        return success([]);
      }

      // Step 4: Fetch session data only for root sessions
      const sessionsData = await this.prisma.chatHistory.groupBy({
        by: ['session_id'],
        where: {
          auth0_user_id: auth0_user_id,
          session_id: { in: rootSessionIds },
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
          let lastAgentType: string | null = null;

          const [firstMessage, lastAgentMessage, chatSession] =
            await Promise.all([
              this.prisma.chatHistory.findFirst({
                where: {
                  session_id: session.session_id,
                  auth0_user_id: auth0_user_id,
                },
                orderBy: { timestamp: 'asc' },
                select: { content: true },
              }),
              this.prisma.chatHistory.findFirst({
                where: {
                  session_id: session.session_id,
                  auth0_user_id: auth0_user_id,
                  role: 'AGENT',
                  agent_type: { not: null },
                },
                orderBy: { timestamp: 'desc' },
                select: { agent_type: true },
              }),
              this.prisma.chatSession.findUnique({
                where: { id: session.session_id, auth0_user_id },
                select: {
                  active_context: true,
                  active_context_updated_at: true,
                },
              }),
            ]);

          if (firstMessage?.content) {
            titlePreview =
              firstMessage.content.substring(0, 50) +
              (firstMessage.content.length > 50 ? '...' : '');
          }

          if (lastAgentMessage) {
            lastAgentType = lastAgentMessage.agent_type;
          }

          // Get active context from JSON field
          const activeContext =
            chatSession?.active_context as ActiveContext | null;

          return {
            id: session.session_id,
            titlePreview: titlePreview,
            lastActivity: session._max.timestamp || new Date(),
            messageCount: session._count.id,
            lastAgentType: lastAgentType,
            activeContext: activeContext || undefined,
            activeContextUpdatedAt:
              chatSession?.active_context_updated_at || undefined,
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

  /**
   * Get messages for a session, including all ancestor session messages
   * This provides a complete conversation view across summarization boundaries
   * Traverses the entire parent hierarchy up to the root session
   * @param auth0UserId User ID
   * @param sessionId Session ID to retrieve messages for
   * @param limit Optional limit on total messages returned (applied after combining all sessions)
   * @returns Combined list of messages from all ancestor sessions and current session, in chronological order
   */
  async getMessagesWithParent(
    auth0UserId: string,
    sessionId: string,
    limit?: number,
  ): Promise<Result<ChatHistory[], HttpException>> {
    try {
      // 1. Find the root session
      let rootSessionId = sessionId;
      let currentSession = await this.prisma.chatSession.findUnique({
        where: { id: sessionId, auth0_user_id: auth0UserId },
      });

      if (!currentSession) {
        return failure(
          new NotFoundException({
            message: 'Session not found',
            code: 'SESSION_NOT_FOUND',
          }),
        );
      }

      while (currentSession.parent_session_id) {
        rootSessionId = currentSession.parent_session_id;
        const parentSession = await this.prisma.chatSession.findUnique({
          where: { id: rootSessionId, auth0_user_id: auth0UserId },
        });
        if (!parentSession) {
          this.logger.warn(
            `Parent session ${rootSessionId} not found, stopping upward traversal.`,
          );
          break;
        }
        currentSession = parentSession;
      }
      this.logger.debug(`Found root session ${rootSessionId} for ${sessionId}`);

      // 2. Find all descendants of the root session
      const allSessionIds = new Set<string>([rootSessionId]);
      const queue: string[] = [rootSessionId];

      while (queue.length > 0) {
        const currentId = queue.shift()!;
        const children = await this.prisma.chatSession.findMany({
          where: {
            parent_session_id: currentId,
            auth0_user_id: auth0UserId,
          },
        });
        for (const child of children) {
          allSessionIds.add(child.id);
          queue.push(child.id);
        }
      }

      this.logger.debug(
        `Full session hierarchy for root ${rootSessionId}: ${Array.from(allSessionIds).join(', ')}`,
      );

      // 3. Fetch the messages of all sessions in the hierarchy. With a limit,
      // the database returns only the newest rows, which are put back in order.
      const messageQuery = {
        where: {
          auth0_user_id: auth0UserId,
          session_id: { in: Array.from(allSessionIds) },
        },
      };
      const allMessages = limit
        ? (
            await this.prisma.chatHistory.findMany({
              ...messageQuery,
              orderBy: { timestamp: 'desc' },
              take: limit,
            })
          ).reverse()
        : await this.prisma.chatHistory.findMany({
            ...messageQuery,
            orderBy: { timestamp: 'asc' },
          });

      this.logger.debug(
        `Returning ${allMessages.length} total messages for session hierarchy starting at ${sessionId}`,
      );

      return success(allMessages);
    } catch (e: unknown) {
      const error = e as Error;
      this.logger.error(
        `Failed to get messages with parent for session ${sessionId}: ${error.message}`,
        error.stack,
      );
      return failure(
        new InternalServerErrorException('Could not retrieve chat messages.'),
      );
    }
  }

  /**
   * Get the most recent session ID in a session hierarchy
   * Traverses the parent-child chain to find the leaf (most recent) session
   * This is used when opening a chat from history to ensure we use the active session
   * @param auth0UserId User ID
   * @param sessionId Starting session ID (may be parent or child)
   * @returns The most recent (leaf) session ID in the hierarchy
   */
  async getMostRecentSessionId(
    auth0UserId: string,
    sessionId: string,
  ): Promise<Result<string, HttpException>> {
    try {
      let currentSessionId = sessionId;

      while (true) {
        const childSession = await this.prisma.chatSession.findFirst({
          where: {
            auth0_user_id: auth0UserId,
            parent_session_id: currentSessionId,
          },
          orderBy: {
            created_at: 'desc',
          },
        });

        if (childSession) {
          currentSessionId = childSession.id;
        } else {
          break;
        }
      }

      this.logger.debug(
        `Most recent session ID for ${sessionId}: ${currentSessionId}${currentSessionId !== sessionId ? ' (traversed hierarchy)' : ' (no children)'}`,
      );

      return success(currentSessionId);
    } catch (e: unknown) {
      const error = e as Error;
      this.logger.error(
        `Failed to get most recent session ID for session ${sessionId}: ${error.message}`,
        error.stack,
      );
      return failure(
        new InternalServerErrorException(
          'Could not retrieve most recent session ID.',
        ),
      );
    }
  }
}
