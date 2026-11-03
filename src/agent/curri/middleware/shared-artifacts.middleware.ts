import { z } from 'zod';
import { createMiddleware } from 'langchain';
import { Command, ReducedValue, StateSchema } from '@langchain/langgraph';
import { ToolMessage } from '@langchain/core/messages';

const sharedArtifactsSchema = new StateSchema({
  shared_artifacts: new ReducedValue(
    // optional, not .default(): zod 4 would list the field as required
    z.record(z.string(), z.unknown()).optional(),
    {
      inputSchema: z.record(z.string(), z.unknown()).optional(),
      // stored is undefined until a tool writes the first artifacts
      reducer: (stored, written) => ({ ...(stored ?? {}), ...written }),
    },
  ),
});

/** The `shared_artifacts` object of a tool result written as JSON, if any */
function readSharedArtifacts(
  message: ToolMessage,
): Record<string, unknown> | undefined {
  if (typeof message.content !== 'string') {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(message.content);
    const artifacts =
      parsed && typeof parsed === 'object'
        ? (parsed as { shared_artifacts?: unknown }).shared_artifacts
        : undefined;
    return artifacts &&
      typeof artifacts === 'object' &&
      !Array.isArray(artifacts)
      ? (artifacts as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keeps `shared_artifacts` (cvId, templateId, canonical_id, item_id...)
 * flowing between tool calls: a tool result carrying a `shared_artifacts`
 * object merges it into graph state, where the next tool reads it.
 */
export function createSharedArtifactsMiddleware() {
  return createMiddleware({
    name: 'SharedArtifactsMiddleware',
    stateSchema: sharedArtifactsSchema,
    wrapToolCall: async (request, handler) => {
      const result = await handler(request);
      if (!ToolMessage.isInstance(result)) {
        return result;
      }
      const artifacts = readSharedArtifacts(result);
      if (!artifacts) {
        return result;
      }
      return new Command({
        update: { shared_artifacts: artifacts, messages: [result] },
      });
    },
  });
}
