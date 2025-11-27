/**
 * Utility for extracting tool calls from LLM responses
 * 
 * DEPRECATED: This file is kept for backward compatibility.
 * New code should use backend/src/agent/utils/tool-call-detection.util.ts
 * which provides comprehensive tool call detection across all provider formats.
 */

import { BaseMessage } from '@langchain/core/messages';
import {
  hasAnyToolCalls as hasAnyToolCallsUnified,
  extractToolCalls as extractToolCallsUnified,
  ExtractedToolCall,
} from '../../utils/tool-call-detection.util';

export type { ExtractedToolCall };

/**
 * @deprecated Use hasAnyToolCalls from tool-call-detection.util.ts
 */
export function hasAnyToolCalls(message: BaseMessage): boolean {
  return hasAnyToolCallsUnified(message);
}

/**
 * @deprecated Use extractToolCalls from tool-call-detection.util.ts
 */
export function extractToolCalls(message: BaseMessage): ExtractedToolCall[] {
  return extractToolCallsUnified(message);
}

/**
 * Type guard for standard tool_calls format
 * @deprecated Use detectToolCalls from tool-call-detection.util.ts for comprehensive detection
 */
export function hasToolCalls(msg: BaseMessage): msg is BaseMessage & {
  tool_calls: Array<{
    id: string;
    name: string;
    args: Record<string, unknown>;
  }>;
} {
  return (
    'tool_calls' in msg &&
    Array.isArray((msg as { tool_calls?: unknown }).tool_calls) &&
    (msg as { tool_calls?: unknown[] }).tool_calls!.length > 0
  );
}
