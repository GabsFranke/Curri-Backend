import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

// maxOutputTokens leaves room for a long chat: GLM rejects a request whose
// prompt plus limit exceed its context (checked on GLM-5, 2026-11-04: 202752).
export const BEDROCK_GLM_4_7: ModelDefinition = {
  id: 'zai.glm-5', // Bedrock model ID
  cost: {
    promptTokensPerDollar: 1666667, // $0.60 / 1M
    completionTokensPerDollar: 454545, // $2.20 / 1M
  },
  metadata: {
    name: 'GLM-5',
    description: 'High-quality model with competitive pricing',
    costLabel: 'Cheap',
    isRecommended: true,
    useFor: 'Quality responses for complex tasks',
    maxContextLength: 204800,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const BEDROCK_GLM_4_7_FLASH: ModelDefinition = {
  id: 'zai.glm-4.7-flash', // Bedrock model ID
  cost: {
    promptTokensPerDollar: 14285714, // $0.07 / 1M
    completionTokensPerDollar: 2500000, // $0.40 / 1M
  },
  metadata: {
    name: 'GLM-4.7 Flash',
    description: 'Fast model for rapid responses',
    costLabel: 'Very Cheap',
    isRecommended: false,
    useFor: 'Fast, cost-effective responses',
    maxContextLength: 204800,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const BEDROCK_GLM_SETTINGS = createProviderSettings({
  providerName: 'AWS Bedrock GLM',
  models: [BEDROCK_GLM_4_7_FLASH, BEDROCK_GLM_4_7],
  defaultFast: BEDROCK_GLM_4_7_FLASH.id,
  defaultQuality: BEDROCK_GLM_4_7.id,
});

export const BedrockGlmAdapter: ProviderAdapter = {
  providerId: 'bedrock-glm',
  settings: BEDROCK_GLM_SETTINGS,

  isEnabled(): boolean {
    const hasBearerToken = !!process.env.AWS_BEARER_TOKEN_BEDROCK;
    const hasCredentials =
      !!process.env.AWS_ACCESS_KEY_ID || !!process.env.AWS_PROFILE;
    const hasRegion = !!process.env.AWS_REGION;
    return hasBearerToken || (hasRegion && hasCredentials);
  },

  getConfig(): ProviderConfig | undefined {
    if (!BedrockGlmAdapter.isEnabled()) return undefined;

    const fastModel =
      process.env.BEDROCK_GLM_FAST_MODEL_NAME ||
      BEDROCK_GLM_SETTINGS.models.fast;
    const qualityModel =
      process.env.BEDROCK_GLM_QUALITY_MODEL_NAME ||
      BEDROCK_GLM_SETTINGS.models.quality;

    return {
      models: {
        fast: fastModel,
        quality: qualityModel,
      },
    };
  },

  getCosts(): LlmProviderCosts {
    if (!BedrockGlmAdapter.isEnabled()) return {};
    const config = BedrockGlmAdapter.getConfig();
    if (!config) return {};

    const costs = {
      [config.models.fast]: resolveProviderCost(
        BEDROCK_GLM_SETTINGS,
        config.models.fast,
      ),
      [config.models.quality]: resolveProviderCost(
        BEDROCK_GLM_SETTINGS,
        config.models.quality,
      ),
    };
    return costs;
  },
};
