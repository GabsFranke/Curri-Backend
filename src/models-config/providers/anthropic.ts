import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

// Claude 5.5 on the Anthropic API, at Anthropic's list prices. Cache prices
// are the 5-minute write (1.25x the input price) and the read (0.1x).
export const CLAUDE_HAIKU: ModelDefinition = {
  id: 'claude-haiku-5-5',
  cost: [
    {
      upTo: 100000,
      promptTokensPerDollar: 10000000, // $0.10 / 1M
      completionTokensPerDollar: 2000000, // $0.50 / 1M
      cacheReadTokensPerDollar: 100000000, // $0.01 / 1M
      cacheWriteTokensPerDollar: 8000000, // $0.125 / 1M
    },
    {
      // Prompts over 100,000 tokens are priced higher on Haiku 5.5.
      upTo: Number.POSITIVE_INFINITY,
      promptTokensPerDollar: 2000000, // $0.50 / 1M
      completionTokensPerDollar: 400000, // $2.50 / 1M
      cacheReadTokensPerDollar: 20000000, // $0.05 / 1M
      cacheWriteTokensPerDollar: 1600000, // $0.625 / 1M
    },
  ],
  metadata: {
    name: 'Haiku 5.5',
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
  id: 'claude-sonnet-5-5',
  cost: {
    promptTokensPerDollar: 500000, // $2 / 1M
    completionTokensPerDollar: 100000, // $10 / 1M
    cacheReadTokensPerDollar: 5000000, // $0.20 / 1M
    cacheWriteTokensPerDollar: 400000, // $2.50 / 1M
  },
  metadata: {
    name: 'Sonnet 5.5',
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
