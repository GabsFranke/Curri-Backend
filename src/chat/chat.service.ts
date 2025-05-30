import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { ChatHistory, ChatRole, Prisma } from '@prisma/client';
import { AddChatMessageDto } from './dto/add-chat-message.dto';
import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
// import { EmbeddingService } from '../embedding/embedding.service'; // For RAG in later phase

interface ToolCallMetadata {
  tool_name: string;
  tool_input: Record<string, unknown>; // Or a more specific type if known
  tool_call_id: string;
}

interface ToolResultMetadata {
  tool_call_id: string;
  tool_output: string | Record<string, unknown> | Array<unknown>; // Output can be complex
  tool_name?: string; // Optional, as per ToolMessage constructor
  is_error?: boolean;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    // private readonly embeddingService: EmbeddingService, // For RAG
  ) {}

  async addMessage(data: AddChatMessageDto): Promise<ChatHistory> {
    try {
      // TODO: In RAG phase, call EmbeddingService if content is suitable
      // let embedding;
      // if (data.role === ChatRole.USER || (data.role === ChatRole.ASSISTANT && !data.metadata?.tool_calls)) {
      //   if (data.content && data.content.trim().length > 0) {
      //     // embedding = await this.embeddingService.generateEmbedding(data.content, 'RETRIEVAL_DOCUMENT');
      //   }
      // }

      const chatMessage = await this.prisma.chatHistory.create({
        data: {
          auth0_user_id: data.auth0_user_id,
          session_id: data.session_id,
          role: data.role,
          content: data.content,
          agent_type: data.agent_type,
          metadata: (data.metadata as Prisma.InputJsonValue) || undefined,
          // content_embedding: embedding, // Add in RAG phase
        },
      });
      return chatMessage;
    } catch (e: unknown) {
      let errorMessage = 'An unknown error occurred';
      let errorStack;
      if (e instanceof Error) {
        errorMessage = e.message;
        errorStack = e.stack;
      } else if (typeof e === 'string') {
        errorMessage = e;
      }
      this.logger.error(
        `Failed to add chat message for session ${data.session_id}: ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException('Could not save chat message.');
    }
  }

  async getMessages(
    sessionId: string,
    limit?: number,
    beforeTimestamp?: Date,
  ): Promise<ChatHistory[]> {
    try {
      return await this.prisma.chatHistory.findMany({
        where: {
          session_id: sessionId,
          timestamp: beforeTimestamp ? { lt: beforeTimestamp } : undefined,
        },
        orderBy: {
          timestamp: 'desc',
        },
        take: limit,
      });
    } catch (e: unknown) {
      let errorMessage = 'An unknown error occurred';
      let errorStack;
      if (e instanceof Error) {
        errorMessage = e.message;
        errorStack = e.stack;
      } else if (typeof e === 'string') {
        errorMessage = e;
      }
      this.logger.error(
        `Failed to get messages for session ${sessionId}: ${errorMessage}`,
        errorStack,
      );
      throw new InternalServerErrorException(
        'Could not retrieve chat messages.',
      );
    }
  }

  async getFormattedHistoryForAgent(
    sessionId: string,
    limit = 20, // Default limit for agent history
  ): Promise<BaseMessage[]> {
    const messages = await this.getMessages(sessionId, limit);
    // Messages are fetched in desc order, reverse to get chronological for agent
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
        case ChatRole.ASSISTANT:
          // Check for tool calls in metadata, as per AGENT_IMPLEMENTATION_DETAIL_PLAN.md
          // metadata: { tool_name: string, tool_input: object, tool_call_id?: string } for TOOL_CALL
          // For ASSISTANT role, if it made a tool call, it should be stored as TOOL_CALL role.
          // If it's a pure text response from assistant, it's AIMessage.
          // The plan states:
          // TOOL_CALL role -> AIMessage with tool_calls property
          // This means the AIMessage itself can represent the decision to call a tool.
          // Let's assume if metadata contains tool_calls, it's an AIMessage that made tool calls.
          // However, the schema has a dedicated TOOL_CALL role.
          // Re-interpreting based on plan:
          // ChatHistory.role = TOOL_CALL -> AIMessage with tool_calls
          // ChatHistory.role = ASSISTANT -> AIMessage (text response)

          // For now, assuming ASSISTANT role in DB is always a text response.
          // Tool calls will be handled by TOOL_CALL case.
          formattedMessages.push(new AIMessage({ content: msg.content }));
          break;
        case ChatRole.TOOL_CALL:
          if (
            msg.metadata &&
            typeof msg.metadata === 'object' &&
            !Array.isArray(msg.metadata)
          ) {
            // Ensure it's an object, not an array
            const toolCallMetadata =
              msg.metadata as unknown as ToolCallMetadata;
            if (
              toolCallMetadata.tool_name &&
              toolCallMetadata.tool_input &&
              toolCallMetadata.tool_call_id
            ) {
              formattedMessages.push(
                new AIMessage({
                  content: msg.content || '', // Content might be an agent thought leading to tool call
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
            // Ensure it's an object, not an array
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
    return formattedMessages;
  }

  // getOrCreateSessionId - as per AGENT_IMPLEMENTATION_DETAIL_PLAN.md, this logic
  // might be more tied to how sessions are initiated (e.g., linked to a CvMetadata.id).
  // For now, assuming session_id is provided by the calling service.
  // async getOrCreateSessionId(userId: string, associatedCvId?: string): Promise<string> {
  //   // Implementation depends on session scoping rules
  //   if (associatedCvId) return associatedCvId; // Example: session is the CV id
  //   // Or generate a new UUID if sessions are independent
  //   // return randomUUID();
  //   throw new Error('Session ID generation/retrieval logic not fully defined.');
  // }
}
