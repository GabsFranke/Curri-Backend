import { type AgentState } from '../../types/agent-state';
import { type UiActionDto } from '../../dto/ui-action.dto';

/**
 * The config a tool receives. The old hierarchy passes `configurable.state`
 * and `configurable.context`; createAgent's ToolNode passes graph state as
 * `state` and runtime context as `context` at the top level.
 */
export interface ToolRuntimeConfig {
  state?: Record<string, unknown>;
  context?: Record<string, unknown>;
  configurable?: {
    state?: AgentState;
    context?: Record<string, unknown>;
    emitUiAction?: (uiAction: UiActionDto) => void;
    [key: string]: unknown;
  };
}

/**
 * The state a tool reads `shared_artifacts` and `context` from.
 * Legacy `configurable.state` wins when present.
 */
export function getToolState(
  config?: ToolRuntimeConfig,
): AgentState | undefined {
  const legacy = config?.configurable?.state;
  if (legacy) {
    return legacy;
  }
  if (!config?.state && !config?.context) {
    return undefined;
  }
  return {
    ...config.state,
    context: config.context ?? config.state?.context,
  } as unknown as AgentState;
}

/** The runtime context of the run (userId, sessionId, cvId, job fields...) */
export function getToolContext<T = Record<string, unknown>>(
  config?: ToolRuntimeConfig,
): T | undefined {
  return (config?.configurable?.context ??
    config?.context ??
    (config?.state?.context as Record<string, unknown> | undefined)) as
    T | undefined;
}
