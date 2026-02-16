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

export const BEDROCK_SETTINGS = createProviderSettings({
  providerName: 'AWS Bedrock',
  models: [BEDROCK_CLAUDE_HAIKU, BEDROCK_CLAUDE_SONNET],
  defaultFast: BEDROCK_CLAUDE_HAIKU.id,
  defaultQuality: BEDROCK_CLAUDE_SONNET.id,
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
