import { registerAs } from '@nestjs/config';
import {
  LlmConfiguration,
  AllLlmProviderCosts,
  ProviderAdapter,
  isTieredCost,
} from './types';

// Import providers (adapters)
import { OpenAiAdapter, OPENAI_SETTINGS } from './providers/openai';
import { GeminiAdapter, GEMINI_SETTINGS } from './providers/gemini';
import { AnthropicAdapter, ANTHROPIC_SETTINGS } from './providers/anthropic';
import { BedrockAdapter, BEDROCK_SETTINGS } from './providers/bedrock';
import {
  BedrockGlmAdapter,
  BEDROCK_GLM_SETTINGS,
} from './providers/bedrock-glm';
import { ChutesGlmAdapter, CHUTES_GLM_SETTINGS } from './providers/chutes';
import { ZaiAdapter, ZAI_SETTINGS } from './providers/zai';
import { OllamaAdapter, OLLAMA_SETTINGS } from './providers/ollama';

// Re-export types for backward compatibility
export * from './types';

// --- Dynamic Provider Registry ---
const PROVIDER_ADAPTERS: ProviderAdapter[] = [
  OpenAiAdapter,
  GeminiAdapter,
  AnthropicAdapter,
  BedrockAdapter,
  BedrockGlmAdapter,
  ChutesGlmAdapter,
  ZaiAdapter,
  OllamaAdapter,
  // New providers can be added here easily
];

export const DEFAULT_LLM_SETTINGS = {
  openai: OPENAI_SETTINGS,
  gemini: GEMINI_SETTINGS,
  anthropic: ANTHROPIC_SETTINGS,
  bedrock: BEDROCK_SETTINGS,
  'bedrock-glm': BEDROCK_GLM_SETTINGS,
  'chutes-glm': CHUTES_GLM_SETTINGS,
  zai: ZAI_SETTINGS,
  ollama: OLLAMA_SETTINGS,
};

export default registerAs('llm', (): LlmConfiguration => {
  const availableProviders: string[] = [];
  const costs: AllLlmProviderCosts = {};
  const providers: LlmConfiguration['providers'] = {};

  // Dynamic configuration generation
  for (const adapter of PROVIDER_ADAPTERS) {
    if (adapter.isEnabled()) {
      availableProviders.push(adapter.providerId);

      const config = adapter.getConfig();
      if (config) {
        // @ts-expect-error - Indexing into specific keys of generic object
        providers[adapter.providerId] = config;
      }

      // @ts-expect-error - Indexing into specific keys of generic object
      costs[adapter.providerId] = adapter.getCosts();
    }
  }

  // --- Fallback Pricing Configuration ---
  let fallbackModelName = 'gpt-4o'; // Ultimate fallback
  let fallbackPromptTPD = 200000;
  let fallbackCompletionTPD = 66666;

  // Try to use the first available provider's quality model
  if (availableProviders.length > 0) {
    const firstProviderId = availableProviders[0];
    const settings =
      DEFAULT_LLM_SETTINGS[
        firstProviderId as keyof typeof DEFAULT_LLM_SETTINGS
      ];

    if (settings) {
      fallbackModelName = settings.models.quality;
      const fallbackCost = settings.costs[fallbackModelName];

      if (fallbackCost) {
        if (isTieredCost(fallbackCost)) {
          fallbackPromptTPD = fallbackCost[0].promptTokensPerDollar;
          fallbackCompletionTPD = fallbackCost[0].completionTokensPerDollar;
        } else {
          fallbackPromptTPD = fallbackCost.promptTokensPerDollar;
          fallbackCompletionTPD = fallbackCost.completionTokensPerDollar;
        }
      }
    }
  }

  // Allow environment variable override for fallback pricing
  const envFallbackModel = process.env.FALLBACK_MODEL_NAME;
  const envFallbackPromptTPD = process.env.FALLBACK_PROMPT_TPD;
  const envFallbackCompletionTPD = process.env.FALLBACK_COMPLETION_TPD;

  if (envFallbackModel) {
    fallbackModelName = envFallbackModel;
  }
  if (envFallbackPromptTPD) {
    fallbackPromptTPD = parseInt(envFallbackPromptTPD, 10);
  }
  if (envFallbackCompletionTPD) {
    fallbackCompletionTPD = parseInt(envFallbackCompletionTPD, 10);
  }

  return {
    availableProviders,
    providers,
    costs,
    fallbackPricing: {
      modelName: fallbackModelName,
      promptTokensPerDollar: fallbackPromptTPD,
      completionTokensPerDollar: fallbackCompletionTPD,
    },
  };
});
