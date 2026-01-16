import { ChatHistory } from '@prisma/client';
import { ChatMessageDto } from '../dto/chat-message.dto';

export function mapChatHistoryToDto(chatHistory: ChatHistory): ChatMessageDto {
  return {
    id: chatHistory.id,
    role: chatHistory.role as ChatMessageDto['role'],
    content: chatHistory.content,
    timestamp: chatHistory.timestamp.toISOString(),
    agent_type: chatHistory.agent_type,
    metadata: chatHistory.metadata
      ? (chatHistory.metadata as Record<string, unknown>)
      : null,
    elapsed_time: chatHistory.elapsed_time ?? null,
    credits_used: chatHistory.credits_used
      ? Number(chatHistory.credits_used)
      : null,
  };
}
