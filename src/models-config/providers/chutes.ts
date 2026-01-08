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
  id: 'zai-org/GLM-4.5',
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
  id: 'zai-org/GLM-4.7',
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

// --- Qwen ---
export const QWEN_THINKING: ModelDefinition = {
  id: 'Qwen/Qwen3-235B-A22B-Thinking-2507',
  cost: {
    promptTokensPerDollar: 9090909, // $0.11/1M
    completionTokensPerDollar: 1666667, // $0.60/1M
  },
  metadata: {
    name: 'Qwen3 Thinking',
    description: 'Good quality and economical',
    costLabel: 'Very Cheap',
    isRecommended: false,
    useFor: 'Cost-effective quality for complex tasks',
    maxContextLength: 262144,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const QWEN_CODER: ModelDefinition = {
  id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8',
  cost: {
    promptTokensPerDollar: 4545455, // $0.22/1M
    completionTokensPerDollar: 1052632, // $0.95/1M
  },
  metadata: {
    name: 'Qwen3 Coder',
    description: 'Good quality and economical',
    costLabel: 'Very Cheap',
    isRecommended: false,
    useFor: 'Affordable quality for complex tasks',
    maxContextLength: 262144,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const CHUTES_QWEN_SETTINGS = createProviderSettings({
  providerName: 'Chutes (Qwen)',
  models: [QWEN_THINKING, QWEN_CODER],
  defaultFast: QWEN_THINKING.id,
  defaultQuality: QWEN_CODER.id,
});

export const ChutesQwenAdapter = createChutesAdapter(
  'chutes-qwen',
  CHUTES_QWEN_SETTINGS,
  'CHUTES_QWEN_FAST_MODEL_NAME',
  'CHUTES_QWEN_QUALITY_MODEL_NAME',
);

// --- DeepSeek ---
export const DEEPSEEK_V3_2: ModelDefinition = {
  id: 'deepseek-ai/DeepSeek-V3.2',
  cost: {
    promptTokensPerDollar: 3703704, // $0.27/1M
    completionTokensPerDollar: 2439024, // $0.41/1M
  },
  metadata: {
    name: 'DeepSeek',
    description: 'Advanced reasoning and economical',
    costLabel: 'Very Cheap',
    isRecommended: false,
    useFor: 'Cost-effective quality for complex tasks',
    maxContextLength: 163840,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const DEEPSEEK_SPECIALE: ModelDefinition = {
  id: 'deepseek-ai/DeepSeek-V3.2-Speciale',
  cost: {
    promptTokensPerDollar: 3703704, // $0.27/1M
    completionTokensPerDollar: 2439024, // $0.41/1M
  },
  metadata: {
    name: 'DeepSeek Speciale',
    description: 'Sophisticated analysis and economical',
    costLabel: 'Very Cheap',
    isRecommended: false,
    useFor: 'Affordable quality for complex tasks',
    maxContextLength: 163840,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const CHUTES_DEEPSEEK_SETTINGS = createProviderSettings({
  providerName: 'Chutes (DeepSeek)',
  models: [DEEPSEEK_V3_2, DEEPSEEK_SPECIALE],
  defaultFast: DEEPSEEK_V3_2.id,
  defaultQuality: DEEPSEEK_SPECIALE.id,
});

export const ChutesDeepseekAdapter = createChutesAdapter(
  'chutes-deepseek',
  CHUTES_DEEPSEEK_SETTINGS,
  'CHUTES_DEEPSEEK_FAST_MODEL_NAME',
  'CHUTES_DEEPSEEK_QUALITY_MODEL_NAME',
);
