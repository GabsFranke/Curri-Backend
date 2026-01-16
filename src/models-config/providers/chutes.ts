import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
  DefaultProviderSettings,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

// --- GLM ---
export const GLM_4_5: ModelDefinition = {
  id: 'zai-org/GLM-4.5-TEE',
  cost: {
    promptTokensPerDollar: 2857143, // $0.35/1M
    completionTokensPerDollar: 645161, // $1.55/1M
  },
  metadata: {
    name: 'GLM-4.5',
    description: 'Good quality at an affordable price',
    costLabel: 'Cheap',
    isDefault: true,
    isRecommended: false,
    useFor: 'Cost-effective rapid responses',
    maxContextLength: 204800,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const GLM_4_7: ModelDefinition = {
  id: 'zai-org/GLM-4.7-TEE',
  cost: {
    promptTokensPerDollar: 2500000, // $0.40/1M
    completionTokensPerDollar: 571429, // $1.75/1M
  },
  metadata: {
    name: 'GLM-4.7',
    description: 'Good quality at an affordable price',
    costLabel: 'Cheap',
    isDefault: true,
    isRecommended: false,
    useFor: 'Affordable quality for standard tasks',
    maxContextLength: 204800,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const CHUTES_GLM_SETTINGS = createProviderSettings({
  providerName: 'Chutes (GLM)',
  models: [GLM_4_5, GLM_4_7],
  defaultFast: GLM_4_5.id,
  defaultQuality: GLM_4_7.id,
});

function createChutesAdapter(
  providerId: string,
  settings: DefaultProviderSettings,
  fastEnvKey: string,
  qualityEnvKey: string,
): ProviderAdapter {
  const adapter: ProviderAdapter = {
    providerId,
    settings,
    isEnabled(): boolean {
      return !!(process.env.CHUTES_API_KEY && process.env.CHUTES_BASE_URL);
    },
    getConfig(): ProviderConfig | undefined {
      if (!adapter.isEnabled()) return undefined;
      return {
        apiKey: process.env.CHUTES_API_KEY,
        baseURL: process.env.CHUTES_BASE_URL,
        models: {
          fast: process.env[fastEnvKey] || settings.models.fast,
          quality: process.env[qualityEnvKey] || settings.models.quality,
        },
      };
    },
    getCosts(): LlmProviderCosts {
      if (!adapter.isEnabled()) return {};
      const config = adapter.getConfig();
      if (!config) return {};
      return {
        [config.models.fast]: resolveProviderCost(settings, config.models.fast),
        [config.models.quality]: resolveProviderCost(
          settings,
          config.models.quality,
        ),
      };
    },
  };
  return adapter;
}

export const ChutesGlmAdapter = createChutesAdapter(
  'chutes-glm',
  CHUTES_GLM_SETTINGS,
  'CHUTES_GLM_FAST_MODEL_NAME',
  'CHUTES_GLM_QUALITY_MODEL_NAME',
);
