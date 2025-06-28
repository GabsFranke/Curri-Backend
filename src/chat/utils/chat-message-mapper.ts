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
  };
}
