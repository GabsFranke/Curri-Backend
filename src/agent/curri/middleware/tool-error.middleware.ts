import { toolErrorMiddleware } from 'langchain';

/**
 * Turns a tool that throws into an `Error:` tool result, so the model reads
 * what went wrong and the run goes on. Without it any thrown tool error ends
 * the run (a ToolNode re-throws when wrapToolCall middleware is present). An
 * aborted run still stops: the error is re-thrown.
 */
export function createToolErrorMiddleware() {
  return toolErrorMiddleware({
    onError: (error, request) => {
      const signal = (request.runtime as { signal?: AbortSignal } | undefined)
        ?.signal;
      if (
        signal?.aborted === true ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        return undefined;
      }
      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    },
  });
}
