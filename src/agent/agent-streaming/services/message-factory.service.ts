import { Injectable } from '@nestjs/common';
import { ChatRole, Prisma } from '@prisma/client';
import { AddChatMessageDto } from 'src/chat/dto/add-chat-message.dto';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';

@Injectable()
export class MessageFactoryService {
  createAgentMessage(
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

  createToolCallMessage(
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

  createToolResultMessage(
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

  getContextMetadata(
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
}
