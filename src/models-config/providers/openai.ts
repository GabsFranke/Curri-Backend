import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

export const GPT_5_MINI: ModelDefinition = {
  id: 'gpt-5-mini',
  cost: {
    promptTokensPerDollar: 4000000, // $0.250 / 1M
    completionTokensPerDollar: 500000, // $2.000 / 1M
  },
  metadata: {
    name: 'GPT-5 Mini',
    description: 'Lightning-fast responses with solid accuracy',
    costLabel: 'Cheap',
    isRecommended: true,
    useFor: 'Quick responses, general tasks, and everyday use',
    maxContextLength: 400000,
    maxOutputTokens: 16384,
    supportsMedia: true,
  },
};

export const GPT_5: ModelDefinition = {
  id: 'gpt-5',
  cost: {
    promptTokensPerDollar: 800000, // $1.250 / 1M
    completionTokensPerDollar: 100000, // $10.000 / 1M
  },
  metadata: {
    name: 'GPT-5',
    description: 'Top-tier reasoning and comprehensive understanding',
    costLabel: 'Expensive',
    isRecommended: true,
    useFor: 'Complex analysis, detailed content, and critical tasks',
    maxContextLength: 400000,
    maxOutputTokens: 16384,
    supportsMedia: true,
  },
};

export const OPENAI_SETTINGS = createProviderSettings({
  providerName: 'OpenAI',
  models: [GPT_5_MINI, GPT_5],
  defaultFast: GPT_5_MINI.id,
  defaultQuality: GPT_5.id,
});

export const OpenAiAdapter: ProviderAdapter = {
  providerId: 'openai',
  settings: OPENAI_SETTINGS,

  isEnabled(): boolean {
    return !!process.env.OPENAI_API_KEY;
  },

  getConfig(): ProviderConfig | undefined {
    if (!OpenAiAdapter.isEnabled()) return undefined;

    const fastModel =
      process.env.OPENAI_FAST_MODEL_NAME || OPENAI_SETTINGS.models.fast;
    const qualityModel =
      process.env.OPENAI_QUALITY_MODEL_NAME || OPENAI_SETTINGS.models.quality;

    return {
      apiKey: process.env.OPENAI_API_KEY,
      models: {
        fast: fastModel,
        quality: qualityModel,
      },
    };
  },

  getCosts(): LlmProviderCosts {
    if (!OpenAiAdapter.isEnabled()) return {};
    const config = OpenAiAdapter.getConfig();
    if (!config) return {};

    return {
      [config.models.fast]: resolveProviderCost(
        OPENAI_SETTINGS,
        config.models.fast,
      ),
      [config.models.quality]: resolveProviderCost(
        OPENAI_SETTINGS,
        config.models.quality,
      ),
    };
  },
};
