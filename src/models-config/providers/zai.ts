import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

// --- Z.AI GLM Models ---
export const ZAI_GLM_4_7: ModelDefinition = {
  id: 'GLM-4.7',
  cost: {
    promptTokensPerDollar: 1666667, // $0.60/1M
    completionTokensPerDollar: 454545, // $2.20/1M
  },
  metadata: {
    name: 'GLM-4.7',
    description: 'High-quality model with competitive pricing',
    costLabel: 'Cheap',
    isDefault: false,
    isRecommended: true,
    useFor: 'Quality responses for complex tasks',
    maxContextLength: 204800,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const ZAI_GLM_4_5_FLASH: ModelDefinition = {
  id: 'GLM-4.5-Flash',
  cost: {
    promptTokensPerDollar: Number.POSITIVE_INFINITY, // Free
    completionTokensPerDollar: Number.POSITIVE_INFINITY, // Free
  },
  metadata: {
    name: 'GLM-4.5-Flash',
    description: 'Free fast model for rapid responses',
    costLabel: 'Very Cheap',
    isDefault: true,
    isRecommended: false,
    useFor: 'Fast, cost-free responses',
    maxContextLength: 204800,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const ZAI_SETTINGS = createProviderSettings({
  providerName: 'Z.AI',
  models: [ZAI_GLM_4_5_FLASH, ZAI_GLM_4_7],
  defaultFast: ZAI_GLM_4_5_FLASH.id,
  defaultQuality: ZAI_GLM_4_7.id,
});

export const ZaiAdapter: ProviderAdapter = {
  providerId: 'zai',
  settings: ZAI_SETTINGS,
  isEnabled(): boolean {
    return !!(process.env.ZAI_API_KEY && process.env.ZAI_BASE_URL);
  },
  getConfig(this: ProviderAdapter): ProviderConfig | undefined {
    if (!this.isEnabled()) return undefined;
    const apiKey = process.env.ZAI_API_KEY;
    const baseURL = process.env.ZAI_BASE_URL;
    const fastModel =
      process.env.ZAI_FAST_MODEL_NAME || this.settings.models.fast;
    const qualityModel =
      process.env.ZAI_QUALITY_MODEL_NAME || this.settings.models.quality;

    return {
      apiKey,
      baseURL,
      models: {
        fast: fastModel,
        quality: qualityModel,
      },
    };
  },
  getCosts(this: ProviderAdapter): LlmProviderCosts {
    if (!this.isEnabled()) return {};
    const config = this.getConfig();
    if (!config) return {};
    return {
      [config.models.fast]: resolveProviderCost(
        this.settings,
        config.models.fast,
      ),
      [config.models.quality]: resolveProviderCost(
        this.settings,
        config.models.quality,
      ),
    };
  },
};
