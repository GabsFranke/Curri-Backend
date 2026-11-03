import { DEFAULT_LLM_SETTINGS } from 'src/models-config/llm.config';
import type { ThinkingLevel } from 'src/models-config/types';

function thinkingOf(modelId: string) {
  for (const settings of Object.values(DEFAULT_LLM_SETTINGS)) {
    const thinking = settings.metadata[modelId]?.thinking;
    if (thinking) {
      return thinking;
    }
  }
  return undefined;
}

/**
 * The additionalModelRequestFields that set a Claude model's thinking, or
 * undefined when the model has no thinking control. No level, or a level the
 * model does not list, means the model's default.
 */
export function thinkingFields(
  modelId: string,
  level?: ThinkingLevel,
): Record<string, unknown> | undefined {
  const thinking = thinkingOf(modelId);
  if (!thinking) {
    return undefined;
  }
  const chosen =
    level && thinking.levels.includes(level) ? level : thinking.default;

  if (chosen === 'off') {
    // Sonnet takes between_tools and rejects disabled; Haiku takes disabled
    return {
      thinking: {
        type: modelId.includes('haiku') ? 'disabled' : 'between_tools',
      },
    };
  }
  if (chosen === 'on') {
    return undefined;
  }
  return {
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort: chosen },
  };
}
