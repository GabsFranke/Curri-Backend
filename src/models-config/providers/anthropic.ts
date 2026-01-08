import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

export const CLAUDE_HAIKU: ModelDefinition = {
  id: 'claude-haiku-4-5',
  cost: {
    promptTokensPerDollar: 1000000, // $1 / 1M
    completionTokensPerDollar: 200000, // $5 / 1M
  },
  metadata: {
    name: 'Haiku 4.5',
    description: 'Efficient and reliable for everyday tasks',
    costLabel: 'Moderate',
    isRecommended: false,
    useFor: 'Balanced speed and quality for routine work',
    maxContextLength: 200000,
    maxOutputTokens: 16384,
    supportsMedia: true,
  },
};

export const CLAUDE_SONNET: ModelDefinition = {
  id: 'claude-sonnet-4-5',
  cost: [
    {
      upTo: 200000,
      promptTokensPerDollar: 333333, // $3/1M
      completionTokensPerDollar: 66667, // $15/1M
    },
    {
      upTo: Number.POSITIVE_INFINITY,
      promptTokensPerDollar: 166667, // $6/1M
      completionTokensPerDollar: 44444, // $22.50/1M
    },
  ],
  metadata: {
    name: 'Sonnet 4.5',
    description: 'Sophisticated analysis and creative excellence',
    costLabel: 'Premium',
    isRecommended: false,
    useFor: 'Premium quality for creative and analytical work',
    maxContextLength: 200000,
    maxOutputTokens: 16384,
    supportsMedia: true,
  },
};

export const ANTHROPIC_SETTINGS = createProviderSettings({
  providerName: 'Anthropic Claude',
  models: [CLAUDE_HAIKU, CLAUDE_SONNET],
  defaultFast: CLAUDE_HAIKU.id,
  defaultQuality: CLAUDE_SONNET.id,
});

export const AnthropicAdapter: ProviderAdapter = {
  providerId: 'anthropic',
  settings: ANTHROPIC_SETTINGS,

  isEnabled(): boolean {
    return !!process.env.ANTHROPIC_API_KEY;
  },

  getConfig(): ProviderConfig | undefined {
    if (!AnthropicAdapter.isEnabled()) return undefined;

    const fastModel =
      process.env.ANTHROPIC_FAST_MODEL_NAME || ANTHROPIC_SETTINGS.models.fast;
    const qualityModel =
      process.env.ANTHROPIC_QUALITY_MODEL_NAME ||
      ANTHROPIC_SETTINGS.models.quality;

    return {
      apiKey: process.env.ANTHROPIC_API_KEY,
      ...(process.env.ANTHROPIC_BASE_URL && {
        baseURL: process.env.ANTHROPIC_BASE_URL,
      }),
      models: {
        fast: fastModel,
        quality: qualityModel,
      },
    };
  },

  getCosts(): LlmProviderCosts {
    if (!AnthropicAdapter.isEnabled()) return {};
    const config = AnthropicAdapter.getConfig();
    if (!config) return {};

    const costs = {
      [config.models.fast]: resolveProviderCost(
        ANTHROPIC_SETTINGS,
        config.models.fast,
      ),
      [config.models.quality]: resolveProviderCost(
        ANTHROPIC_SETTINGS,
        config.models.quality,
      ),
    };
    return costs;
  },
};
