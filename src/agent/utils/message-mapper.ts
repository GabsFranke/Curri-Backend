import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  ChatMessage, // Added for flexibility with other roles
} from '@langchain/core/messages';
import { Logger } from '@nestjs/common';

// Define a more specific type for the plain message objects for clarity
export interface PlainMessage {
  type: 'human' | 'ai' | 'system' | 'tool' | 'generic';
  content: string | null;
  role?: string; // For 'generic' type using ChatMessage
  tool_calls?: { name: string; args: Record<string, unknown>; id?: string }[];
  tool_call_id?: string;
  additional_kwargs?: Record<string, unknown>;
  name?: string; // For AIMessage (optional name for the AI)
}

const logger = new Logger('MessageMapperUtil');

export function mapPlainMessagesToLangchain(
  plainMessages: PlainMessage[],
): BaseMessage[] {
  if (!plainMessages || plainMessages.length === 0) {
    return [];
  }

  return plainMessages.map((msg) => {
    const content = msg.content ?? ''; // Default to empty string if content is null
    const additional_kwargs = msg.additional_kwargs || {};

    switch (msg.type) {
      case 'human':
        return new HumanMessage({ content, additional_kwargs });
      case 'ai':
        return new AIMessage({
          content,
          tool_calls: msg.tool_calls,
          additional_kwargs,
          name: msg.name,
        });
      case 'system':
        return new SystemMessage({ content, additional_kwargs });
      case 'tool':
        if (!msg.tool_call_id) {
          logger.error(
            'ToolMessage is missing required "tool_call_id". Skipping message.',
            JSON.stringify(msg),
          );
          // Or throw new Error('ToolMessage missing tool_call_id');
          // Depending on how strictly you want to enforce this.
          // For now, returning a ChatMessage to avoid breaking the flow, but this is not ideal.
          return new ChatMessage({
            content: `Error: Tool call ID missing for: ${content}`,
            role: 'system',
          });
        }
        return new ToolMessage({
          content,
          tool_call_id: msg.tool_call_id,
          additional_kwargs,
        });
      case 'generic':
        if (!msg.role) {
          logger.error(
            'Generic ChatMessage is missing required "role". Skipping message.',
            JSON.stringify(msg),
          );
          return new ChatMessage({
            content: `Error: Role missing for generic message: ${content}`,
            role: 'system', // Fallback role
          });
        }
        return new ChatMessage({
          content,
          role: msg.role,
          additional_kwargs,
        });
      default:
        logger.warn(
          `Unknown message type: "${String(msg.type)}". Treating as generic ChatMessage with role "unknown". Original message: ${JSON.stringify(msg)}`,
        );
        return new ChatMessage({
          content,
          role: msg.role || 'unknown', // Use provided role or fallback
          additional_kwargs,
        });
    }
  });
}
