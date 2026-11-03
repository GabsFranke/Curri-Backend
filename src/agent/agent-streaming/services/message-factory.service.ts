import { Injectable } from '@nestjs/common';
import { ChatRole, Prisma } from '@prisma/client';
import { AddChatMessageDto } from 'src/chat/dto/add-chat-message.dto';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';
import { type AgentTier } from '../../types/stream-events';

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
    hierarchicalMetadata?: {
      tier: AgentTier;
      agentName: string;
      node?: string;
      namespace?: string[];
    },
    extraMetadata?: Record<string, unknown>,
  ): AddChatMessageDto {
    const totalTokens =
      (tokenUsage?.promptTokens ?? 0) +
      (tokenUsage?.completionTokens ?? 0) +
      (tokenUsage?.cacheReadTokens ?? 0) +
      (tokenUsage?.cacheWriteTokens ?? 0);

    return {
      auth0_user_id: authUserId,
      session_id: sessionId,
      role: ChatRole.AGENT,
      content,
      // Use the specific agent name from hierarchy if available, otherwise fall back to agentType
      agent_type: hierarchicalMetadata?.agentName || agentType,
      metadata: {
        type: 'agent_response',
        agent_type: agentType,
        promptTokens: tokenUsage?.promptTokens,
        completionTokens: tokenUsage?.completionTokens,
        cacheReadTokens: tokenUsage?.cacheReadTokens,
        cacheWriteTokens: tokenUsage?.cacheWriteTokens,
        totalTokens: totalTokens,
        modelName: modelName,
        maxOutputTokens: maxOutputTokens,
        ...(hierarchicalMetadata && {
          tier: hierarchicalMetadata.tier,
          agentName: hierarchicalMetadata.agentName,
          node: hierarchicalMetadata.node,
          namespace: hierarchicalMetadata.namespace,
        }),
        ...(contextMetadata && {
          contextChangeEvent: contextMetadata.contextChangeEvent,
          context: contextMetadata.context,
          previousContext: contextMetadata.previousContext,
        }),
        ...extraMetadata,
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
    hierarchicalMetadata?: {
      tier: AgentTier;
      agentName: string;
      node?: string;
      namespace?: string[];
    },
    contextMetadata?: {
      contextChangeEvent: boolean;
      context: Record<string, unknown>;
      previousContext?: Record<string, unknown> | null;
    },
    extraMetadata?: Record<string, unknown>,
  ): AddChatMessageDto {
    // Extract user_facing_msg from args if present
    const args = toolCall.args as Record<string, unknown> | undefined;
    const userFacingMsg = args?.user_facing_msg as string | undefined;

    // Use user_facing_msg if provided, otherwise humanize tool name
    const displayMessage =
      userFacingMsg || this.humanizeToolName(toolCall.name);

    return {
      auth0_user_id: authUserId,
      session_id: sessionId,
      role: ChatRole.TOOL_CALL,
      content: `🔧 ${displayMessage}`,
      // Use the specific agent name from hierarchy if available, otherwise fall back to agentType
      agent_type: hierarchicalMetadata?.agentName || agentType,
      metadata: {
        type: 'tool_call',
        tool_name: toolCall.name,
        tool_input: toolCall.args,
        tool_call_id: toolCall.id,
        tool_call: toolCall,
        user_facing_msg: userFacingMsg, // Include for frontend
        ...(hierarchicalMetadata && {
          tier: hierarchicalMetadata.tier,
          agentName: hierarchicalMetadata.agentName,
          node: hierarchicalMetadata.node,
          namespace: hierarchicalMetadata.namespace,
        }),
        ...(contextMetadata && {
          contextChangeEvent: contextMetadata.contextChangeEvent,
          context: contextMetadata.context,
          previousContext: contextMetadata.previousContext,
        }),
        ...extraMetadata,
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
    hierarchicalMetadata?: {
      tier: AgentTier;
      agentName: string;
      node?: string;
      namespace?: string[];
    },
    contextMetadata?: Record<string, unknown>,
    extraMetadata?: Record<string, unknown>,
  ): AddChatMessageDto {
    return {
      auth0_user_id: authUserId,
      session_id: sessionId,
      role: ChatRole.TOOL_RESULT,
      content: `Result from: ${toolName}`,
      // Use the specific agent name from hierarchy if available, otherwise fall back to agentType
      agent_type: hierarchicalMetadata?.agentName || agentType,
      metadata: {
        type: 'tool_result',
        tool_name: toolName,
        tool_output: toolResultContent,
        tool_call_id: toolCallId,
        ...(hierarchicalMetadata && {
          tier: hierarchicalMetadata.tier,
          agentName: hierarchicalMetadata.agentName,
          node: hierarchicalMetadata.node,
          namespace: hierarchicalMetadata.namespace,
        }),
        ...(contextMetadata && { context_metadata: contextMetadata }),
        ...extraMetadata,
      },
      elapsed_time: elapsedTime,
      credits_used:
        creditsUsed !== undefined ? new Prisma.Decimal(creditsUsed) : undefined,
    };
  }

  getContextMetadata(
    contextAlreadyAdded: boolean | undefined,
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
    // Only add context if it changed AND hasn't been added yet
    // This ensures context appears on the FIRST message only (tool call or agent message)
    if (!contextAlreadyAdded && contextChanged && currentContext) {
      return {
        contextChangeEvent: true,
        context: currentContext,
        previousContext: previousContext,
      };
    }

    return undefined;
  }

  /**
   * Convert snake_case tool name to human-readable Title Case format
   * Example: get_profile_section -> Get Profile Section
   */
  private humanizeToolName(toolName: string): string {
    return toolName
      .split('_')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  }
}
