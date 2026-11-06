import { createMiddleware } from 'langchain';
import { ToolMessage } from '@langchain/core/messages';

function warningsOf(message: ToolMessage): string[] {
  const warnings = message.metadata?.warnings;
  return Array.isArray(warnings)
    ? warnings.filter((w): w is string => typeof w === 'string')
    : [];
}

/**
 * deepagents' write_file and edit_file put the backend's `metadata` on the tool
 * message but their content is a fixed sentence, so the model never sees it.
 * The template backend reports CSS warnings there; this appends them to the
 * content.
 */
export function createToolWarningsMiddleware() {
  return createMiddleware({
    name: 'ToolWarningsMiddleware',
    wrapToolCall: async (request, handler) => {
      const result = await handler(request);
      if (
        !ToolMessage.isInstance(result) ||
        typeof result.content !== 'string'
      ) {
        return result;
      }
      const warnings = warningsOf(result);
      if (warnings.length === 0) {
        return result;
      }
      return new ToolMessage({
        content: `${result.content}\n\nWarnings:\n${warnings.map((w) => `- ${w}`).join('\n')}`,
        tool_call_id: result.tool_call_id,
        name: result.name,
        status: result.status,
        metadata: result.metadata,
      });
    },
  });
}
