/**
 * Constants for agent streaming service
 */

/**
 * Storage path prefix for chat attachments
 * Format: chat-attachments/{sanitizedUserId}/{sessionId}/{messageId}/{filename}
 */
export const CHAT_ATTACHMENTS_PREFIX = 'chat-attachments';

/**
 * Most files a single chat message may carry
 */
export const MAX_FILES_PER_MESSAGE = 3;

/**
 * Largest single attachment, in bytes
 */
export const CHAT_FILE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Largest text field of a chat upload (the context is one of them), in bytes
 */
export const CHAT_FIELD_MAX_BYTES = 2 * 1024 * 1024;
