import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

export const BEDROCK_CLAUDE_HAIKU: ModelDefinition = {
  id: 'us.anthropic.claude-haiku-4-5-20251001-v1:0', // Cross-region inference profile
  cost: {
    promptTokensPerDollar: 1000000, // $1 / 1M
    completionTokensPerDollar: 200000, // $5 / 1M
  },
  metadata: {
    name: 'Claude Haiku',
    description: 'Fast and efficient for everyday tasks',
    costLabel: 'Moderate',
    isRecommended: false,
    useFor: 'Quick responses and routine tasks',
    maxContextLength: 200000,
    maxOutputTokens: 8192,
    supportsMedia: true,
  },
};

export const BEDROCK_CLAUDE_SONNET: ModelDefinition = {
  id: 'us.anthropic.claude-sonnet-4-5-20250929-v1:0', // Cross-region inference profile
  cost: {
    promptTokensPerDollar: 333333, // $3 / 1M
    completionTokensPerDollar: 66667, // $15 / 1M
  },
  metadata: {
    name: 'Claude Sonnet',
    description: 'Balanced intelligence and performance',
    costLabel: 'Premium',
    isRecommended: true,
    useFor: 'Complex reasoning and content generation',
    maxContextLength: 200000,
    maxOutputTokens: 8192,
    supportsMedia: true,
  },
};

// Claude 5.5 through the US cross-region inference profile. Prices are
// Anthropic's list prices plus the 10% Bedrock charges for regional and
// multi-region (US) endpoints over global ones, checked 2026-10-17 at
// platform.claude.com/docs/en/about-claude/pricing and
// .../build-with-claude/claude-in-amazon-bedrock#regions. Cache prices
// (5-minute writes and reads) come from the Bedrock price list for geo and
// in-region cross-region inference, as of 2026-10-19.
export const BEDROCK_CLAUDE_HAIKU_5_5: ModelDefinition = {
  id: 'us.anthropic.claude-haiku-5-5',
  cost: [
    {
      upTo: 100000,
      promptTokensPerDollar: 9090909, // $0.11 / 1M ($0.10 list)
      completionTokensPerDollar: 1818182, // $0.55 / 1M ($0.50 list)
      cacheReadTokensPerDollar: 90909091, // $0.011 / 1M
      cacheWriteTokensPerDollar: 7272727, // $0.1375 / 1M
    },
    {
      // Prompts over 100,000 tokens are priced higher on Haiku 5.5.
      upTo: Number.POSITIVE_INFINITY,
      promptTokensPerDollar: 1818182, // $0.55 / 1M ($0.50 list)
      completionTokensPerDollar: 363636, // $2.75 / 1M ($2.50 list)
      cacheReadTokensPerDollar: 18181818, // $0.055 / 1M
      cacheWriteTokensPerDollar: 1454545, // $0.6875 / 1M
    },
  ],
  metadata: {
    name: 'Claude Haiku',
    description: 'Fast and efficient for everyday tasks',
    costLabel: 'Moderate',
    isRecommended: false,
    useFor: 'Quick responses and routine tasks',
    maxContextLength: 200000,
    maxOutputTokens: 8192,
    supportsMedia: true,
  },
};

export const BEDROCK_CLAUDE_SONNET_5_5: ModelDefinition = {
  id: 'us.anthropic.claude-sonnet-5-5',
  cost: {
    promptTokensPerDollar: 454545, // $2.20 / 1M ($2 list)
    completionTokensPerDollar: 90909, // $11 / 1M ($10 list)
    // 0.05x the input price, not the 0.1x of the other models: this is the
    // listed Bedrock price for Sonnet 5.5 cache reads
    cacheReadTokensPerDollar: 9090909, // $0.11 / 1M
    cacheWriteTokensPerDollar: 363636, // $2.75 / 1M
  },
  metadata: {
    name: 'Claude Sonnet',
    description: 'Balanced intelligence and performance',
    costLabel: 'Premium',
    isRecommended: true,
    useFor: 'Complex reasoning and content generation',
    maxContextLength: 200000,
    maxOutputTokens: 8192,
    supportsMedia: true,
  },
};

export const BEDROCK_SETTINGS = createProviderSettings({
  providerName: 'AWS Bedrock',
  // The 4.5 models stay priced for anyone who still selects them.
  models: [
    BEDROCK_CLAUDE_HAIKU_5_5,
    BEDROCK_CLAUDE_SONNET_5_5,
    BEDROCK_CLAUDE_HAIKU,
    BEDROCK_CLAUDE_SONNET,
  ],
  defaultFast: BEDROCK_CLAUDE_HAIKU_5_5.id,
  defaultQuality: BEDROCK_CLAUDE_SONNET_5_5.id,
});

export const BedrockAdapter: ProviderAdapter = {
  providerId: 'bedrock',
  settings: BEDROCK_SETTINGS,

  isEnabled(): boolean {
    const hasBearerToken = !!process.env.AWS_BEARER_TOKEN_BEDROCK;
    const hasCredentials =
      !!process.env.AWS_ACCESS_KEY_ID || !!process.env.AWS_PROFILE;
    const hasRegion = !!process.env.AWS_REGION;
    return hasBearerToken || (hasRegion && hasCredentials);
  },

  getConfig(): ProviderConfig | undefined {
    if (!BedrockAdapter.isEnabled()) return undefined;

    const fastModel =
      process.env.BEDROCK_FAST_MODEL_NAME || BEDROCK_SETTINGS.models.fast;
    const qualityModel =
      process.env.BEDROCK_QUALITY_MODEL_NAME || BEDROCK_SETTINGS.models.quality;

    return {
      models: {
        fast: fastModel,
        quality: qualityModel,
      },
    };
  },

  getCosts(): LlmProviderCosts {
    if (!BedrockAdapter.isEnabled()) return {};
    const config = BedrockAdapter.getConfig();
    if (!config) return {};

    const costs = {
      [config.models.fast]: resolveProviderCost(
        BEDROCK_SETTINGS,
        config.models.fast,
      ),
      [config.models.quality]: resolveProviderCost(
        BEDROCK_SETTINGS,
        config.models.quality,
      ),
    };
    return costs;
  },
};
