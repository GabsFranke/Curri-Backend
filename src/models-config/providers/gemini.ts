import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

export const GEMINI_FLASH: ModelDefinition = {
  id: 'gemini-flash-latest',
  cost: {
    promptTokensPerDollar: 3333333, // $0.30 / 1M
    completionTokensPerDollar: 400000, // $2.50 / 1M
  },
  metadata: {
    name: 'Gemini Flash',
    description: 'Quick processing with excellent value',
    costLabel: 'Very Cheap',
    isRecommended: false,
    useFor: 'Budget-friendly quick tasks and high-volume processing',
    maxContextLength: 200000,
    maxOutputTokens: 16384,
    supportsMedia: true,
  },
};

export const GEMINI_PRO: ModelDefinition = {
  id: 'gemini-2.5-pro',
  cost: [
    {
      upTo: 200000,
      promptTokensPerDollar: 800000, // $1.25/1M
      completionTokensPerDollar: 100000, // $10/1M
    },
    {
      upTo: Number.POSITIVE_INFINITY,
      promptTokensPerDollar: 400000, // $2.50/1M
      completionTokensPerDollar: 66667, // $15/1M
    },
  ],
  metadata: {
    name: 'Gemini Pro',
    description: 'Advanced reasoning with tiered pricing',
    costLabel: 'Moderate',
    isRecommended: false,
    useFor: 'Balanced performance for complex reasoning tasks',
    maxContextLength: 200000,
    maxOutputTokens: 16384,
    supportsMedia: true,
  },
};

export const GEMINI_SETTINGS = createProviderSettings({
  providerName: 'Google Gemini',
  models: [GEMINI_FLASH, GEMINI_PRO],
  defaultFast: GEMINI_FLASH.id,
  defaultQuality: GEMINI_PRO.id,
});

export const GeminiAdapter: ProviderAdapter = {
  providerId: 'gemini',
  settings: GEMINI_SETTINGS,

  isEnabled(): boolean {
    return !!(process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY);
  },

  getConfig(): ProviderConfig | undefined {
    if (!GeminiAdapter.isEnabled()) return undefined;

    const fastModel =
      process.env.GEMINI_FAST_MODEL_NAME || GEMINI_SETTINGS.models.fast;
    const qualityModel =
      process.env.GEMINI_QUALITY_MODEL_NAME || GEMINI_SETTINGS.models.quality;

    return {
      apiKey: process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY,
      models: {
        fast: fastModel,
        quality: qualityModel,
      },
    };
  },

  getCosts(): LlmProviderCosts {
    if (!GeminiAdapter.isEnabled()) return {};
    const config = GeminiAdapter.getConfig();
    if (!config) return {};

    return {
      [config.models.fast]: resolveProviderCost(
        GEMINI_SETTINGS,
        config.models.fast,
      ),
      [config.models.quality]: resolveProviderCost(
        GEMINI_SETTINGS,
        config.models.quality,
      ),
    };
  },
};
