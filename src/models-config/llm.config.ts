import { registerAs } from '@nestjs/config';

// --- Configuration Interfaces ---
export interface LlmSimpleCost {
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
}

export interface LlmTieredCost {
  upTo: number; // Max prompt tokens for this tier
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
}

export type LlmCost = LlmSimpleCost | LlmTieredCost[];

export function isTieredCost(cost: LlmCost): cost is LlmTieredCost[] {
  return Array.isArray(cost);
}

export interface LlmProviderCosts {
  [modelName: string]: LlmCost;
}

export interface AllLlmProviderCosts {
  // Renamed from AllLlmCosts to avoid conflict
  openai?: LlmProviderCosts;
  gemini?: LlmProviderCosts;
  chutes?: LlmProviderCosts;
  // Add other providers as needed
}

export interface ModelMapping {
  fast: string;
  quality: string;
}

export interface ProviderConfig {
  apiKey?: string;
  models: ModelMapping;
  baseURL?: string; // Add baseURL for Chutes provider
}

export interface FallbackPricing {
  modelName: string;
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
}

export interface LlmConfiguration {
  availableProviders: string[]; // List of providers with valid API keys
  providers: {
    openai?: ProviderConfig;
    gemini?: ProviderConfig;
    anthropic?: ProviderConfig;
    chutes?: ProviderConfig & { baseURL: string }; // Chutes requires baseURL
  };
  costs: AllLlmProviderCosts;
  fallbackPricing: FallbackPricing; // Configurable fallback pricing
}

// --- Default Settings Object ---
// DefaultModelDetail interface removed as it's equivalent to LlmCost
export interface ModelMetadata {
  name: string; // Display name
  description: string;
  costLabel: 'Very Cheap' | 'Cheap' | 'Moderate' | 'Expensive' | 'Premium';
  isDefault?: boolean; // Whether this is the default model for its category
  isRecommended?: boolean; // Whether this model is recommended
  useFor?: string; // What this model is best suited for
  maxContextLength: number; // Maximum context window size in tokens
  maxOutputTokens: number; // Maximum number of tokens to generate in a response
  supportsMedia?: boolean; // Whether this model supports image/PDF inputs (default: true for most models)
}

export interface DefaultProviderSettings {
  providerName: string; // Display name for the provider
  models: {
    fast: string;
    quality: string;
  };
  costs: {
    [modelName: string]: LlmCost;
  };
  metadata: {
    [modelName: string]: ModelMetadata;
  };
}

export const DEFAULT_LLM_SETTINGS: {
  openai: DefaultProviderSettings;
  gemini: DefaultProviderSettings;
  chutes: DefaultProviderSettings;
  anthropic: DefaultProviderSettings;
} = {
  openai: {
    providerName: 'OpenAI',
    models: {
      fast: 'gpt-5-mini',
      quality: 'gpt-5',
    },
    costs: {
      'gpt-5-mini': {
        promptTokensPerDollar: 4000000, // $0.250 / 1M
        completionTokensPerDollar: 500000, // $2.000 / 1M
      },
      'gpt-5': {
        promptTokensPerDollar: 800000, // $1.250 / 1M
        completionTokensPerDollar: 100000, // $10.000 / 1M
      },
    },
    metadata: {
      'gpt-5-mini': {
        name: 'GPT-5 Mini',
        description: 'Lightning-fast responses with solid accuracy',
        costLabel: 'Cheap',
        isDefault: true,
        isRecommended: true,
        useFor: 'Quick responses, general tasks, and everyday use',
        maxContextLength: 400000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
      'gpt-5': {
        name: 'GPT-5',
        description: 'Top-tier reasoning and comprehensive understanding',
        costLabel: 'Expensive',
        isDefault: true,
        isRecommended: true,
        useFor: 'Complex analysis, detailed content, and critical tasks',
        maxContextLength: 400000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
    },
  },
  gemini: {
    providerName: 'Google Gemini',
    models: {
      fast: 'gemini-2.5-flash',
      quality: 'gemini-2.5-pro',
    },
    costs: {
      'gemini-2.5-flash': {
        promptTokensPerDollar: 3333333, // $0.30 / 1M
        completionTokensPerDollar: 400000, // $2.50 / 1M
      },
      'gemini-2.5-pro': [
        {
          upTo: 200000,
          promptTokensPerDollar: 800000, // $1.25/1M
          completionTokensPerDollar: 100000, // $10/1M
        },
        {
          upTo: Number.POSITIVE_INFINITY,
          promptTokensPerDollar: 400000, // $2.50/1M
          completionTokensPerDollar: 66666, // $15/1M
        },
      ],
    },
    metadata: {
      'gemini-2.5-flash': {
        name: 'Gemini 2.5 Flash',
        description: 'Quick processing with excellent value',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Budget-friendly quick tasks and high-volume processing',
        maxContextLength: 200000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
      'gemini-2.5-pro': {
        name: 'Gemini 2.5 Pro',
        description: 'Advanced reasoning with tiered pricing',
        costLabel: 'Moderate',
        isRecommended: false,
        useFor: 'Balanced performance for complex reasoning tasks',
        maxContextLength: 200000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
    },
  },
  anthropic: {
    providerName: 'Anthropic Claude',
    models: {
      fast: 'haiku-4.5',
      quality: 'sonnet-4.5',
    },
    costs: {
      'haiku-4.5': {
        promptTokensPerDollar: 1000000, // $1 / 1M
        completionTokensPerDollar: 200000, // $5 / 1M
      },
      'sonnet-4.5': [
        {
          upTo: 200000,
          promptTokensPerDollar: 333333, // $3/1M
          completionTokensPerDollar: 66666, // $15/1M
        },
        {
          upTo: Number.POSITIVE_INFINITY,
          promptTokensPerDollar: 166666, // $6/1M
          completionTokensPerDollar: 44444, // $22.50/1M
        },
      ],
    },
    metadata: {
      'haiku-4.5': {
        name: 'Haiku 4.5',
        description: 'Efficient and reliable for everyday tasks',
        costLabel: 'Moderate',
        isRecommended: false,
        useFor: 'Balanced speed and quality for routine work',
        maxContextLength: 200000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
      'sonnet-4.5': {
        name: 'Sonnet 4.5',
        description: 'Sophisticated analysis and creative excellence',
        costLabel: 'Premium',
        isRecommended: false,
        useFor: 'Premium quality for creative and analytical work',
        maxContextLength: 200000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
    },
  },
  chutes: {
    providerName: 'Chutes',
    models: {
      fast: 'zai-org/GLM-4.5-Air',
      quality: 'zai-org/GLM-4.6-FP8',
    },
    costs: {
      'zai-org/GLM-4.5-Air': {
        promptTokensPerDollar: 10000000,
        completionTokensPerDollar: 5000000,
      },
      'zai-org/GLM-4.6-FP8': {
        promptTokensPerDollar: 2000000, // $0.50 / 1M
        completionTokensPerDollar: 571428, // $1.75 / 1M
      },
    },
    metadata: {
      'zai-org/GLM-4.5-Air': {
        name: 'GLM-4.5 Air',
        description: 'Ultra-fast and economical',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Cost-effective rapid responses and testing',
        maxContextLength: 128000,
        maxOutputTokens: 16384,
        supportsMedia: false, // GLM models don't support media inputs
      },
      'zai-org/GLM-4.6-FP8': {
        name: 'GLM-4.6 FP8',
        description: 'Good quality at an affordable price',
        costLabel: 'Cheap',
        isRecommended: false,
        useFor: 'Affordable quality for standard tasks',
        maxContextLength: 204800,
        maxOutputTokens: 16384,
        supportsMedia: false, // GLM models don't support media inputs
      },
    },
  },
};

export default registerAs('llm', (): LlmConfiguration => {
  const openAiApiKey = process.env.OPENAI_API_KEY;
  const googleApiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY; // Prefer GOOGLE_API_KEY
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  const chutesApiKey = process.env.CHUTES_API_KEY;
  const chutesBaseUrl = process.env.CHUTES_BASE_URL;

  // Build list of available providers based on API keys
  const availableProviders: string[] = [];
  if (openAiApiKey) availableProviders.push('openai');
  if (googleApiKey) availableProviders.push('gemini');
  if (anthropicApiKey) availableProviders.push('anthropic');
  if (chutesApiKey && chutesBaseUrl) availableProviders.push('chutes');

  // --- Model Names from Env or Defaults ---
  const openaiFastModel =
    process.env.OPENAI_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.openai.models.fast;
  const openaiQualityModel =
    process.env.OPENAI_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.openai.models.quality;
  const geminiFastModel =
    process.env.GEMINI_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.gemini.models.fast;
  const geminiQualityModel =
    process.env.GEMINI_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.gemini.models.quality;

  const anthropicFastModel =
    process.env.ANTHROPIC_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.anthropic.models.fast;
  const anthropicQualityModel =
    process.env.ANTHROPIC_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.anthropic.models.quality;

  const chutesFastModel =
    process.env.CHUTES_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.chutes.models.fast;
  const chutesQualityModel =
    process.env.CHUTES_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS.chutes.models.quality;

  // --- Costs from Env or Defaults ---
  const costs: AllLlmProviderCosts = {};

  if (openAiApiKey) {
    costs.openai = {
      [openaiFastModel]:
        DEFAULT_LLM_SETTINGS.openai.costs[openaiFastModel] ||
        DEFAULT_LLM_SETTINGS.openai.costs[
          DEFAULT_LLM_SETTINGS.openai.models.fast
        ],
      [openaiQualityModel]:
        DEFAULT_LLM_SETTINGS.openai.costs[openaiQualityModel] ||
        DEFAULT_LLM_SETTINGS.openai.costs[
          DEFAULT_LLM_SETTINGS.openai.models.quality
        ],
    };
  }

  if (googleApiKey) {
    costs.gemini = {
      [geminiFastModel]:
        DEFAULT_LLM_SETTINGS.gemini.costs[geminiFastModel] ||
        DEFAULT_LLM_SETTINGS.gemini.costs[
          DEFAULT_LLM_SETTINGS.gemini.models.fast
        ],
      [geminiQualityModel]:
        DEFAULT_LLM_SETTINGS.gemini.costs[geminiQualityModel] ||
        DEFAULT_LLM_SETTINGS.gemini.costs[
          DEFAULT_LLM_SETTINGS.gemini.models.quality
        ],
    };
  }

  if (chutesApiKey && chutesBaseUrl) {
    costs.chutes = {
      [chutesFastModel]:
        DEFAULT_LLM_SETTINGS.chutes.costs[chutesFastModel] ||
        DEFAULT_LLM_SETTINGS.chutes.costs[
          DEFAULT_LLM_SETTINGS.chutes.models.fast
        ],
      [chutesQualityModel]:
        DEFAULT_LLM_SETTINGS.chutes.costs[chutesQualityModel] ||
        DEFAULT_LLM_SETTINGS.chutes.costs[
          DEFAULT_LLM_SETTINGS.chutes.models.quality
        ],
    };
  }

  // --- Fallback Pricing Configuration ---
  // Use the first available provider's quality model as fallback
  let fallbackModelName = 'gpt-4o'; // Ultimate fallback
  let fallbackPromptTPD = 200000; // $5 per 1M tokens
  let fallbackCompletionTPD = 66666; // $15 per 1M tokens

  // Try to use the first available provider's quality model
  if (availableProviders.length > 0) {
    const firstProvider = availableProviders[0];
    const providerSettings =
      DEFAULT_LLM_SETTINGS[firstProvider as keyof typeof DEFAULT_LLM_SETTINGS];

    if (providerSettings) {
      fallbackModelName = providerSettings.models.quality;
      const fallbackCost = providerSettings.costs[fallbackModelName];

      if (fallbackCost && !isTieredCost(fallbackCost)) {
        fallbackPromptTPD = fallbackCost.promptTokensPerDollar;
        fallbackCompletionTPD = fallbackCost.completionTokensPerDollar;
      } else if (fallbackCost && isTieredCost(fallbackCost)) {
        // Use the first tier for fallback
        fallbackPromptTPD = fallbackCost[0].promptTokensPerDollar;
        fallbackCompletionTPD = fallbackCost[0].completionTokensPerDollar;
      }
    }
  }

  // Allow environment variable override for fallback pricing
  const envFallbackModel = process.env.FALLBACK_MODEL_NAME;
  const envFallbackPromptTPD = process.env.FALLBACK_PROMPT_TPD;
  const envFallbackCompletionTPD = process.env.FALLBACK_COMPLETION_TPD;

  if (envFallbackModel) {
    fallbackModelName = envFallbackModel;
  }
  if (envFallbackPromptTPD) {
    fallbackPromptTPD = parseInt(envFallbackPromptTPD, 10);
  }
  if (envFallbackCompletionTPD) {
    fallbackCompletionTPD = parseInt(envFallbackCompletionTPD, 10);
  }

  const configuration: LlmConfiguration = {
    availableProviders,
    providers: {
      openai: openAiApiKey
        ? {
            apiKey: openAiApiKey,
            models: {
              fast: openaiFastModel,
              quality: openaiQualityModel,
            },
          }
        : undefined,
      gemini: googleApiKey
        ? {
            apiKey: googleApiKey,
            models: {
              fast: geminiFastModel,
              quality: geminiQualityModel,
            },
          }
        : undefined,
      anthropic: anthropicApiKey
        ? {
            apiKey: anthropicApiKey,
            models: {
              fast: anthropicFastModel,
              quality: anthropicQualityModel,
            },
          }
        : undefined,
      chutes:
        chutesApiKey && chutesBaseUrl
          ? {
              apiKey: chutesApiKey,
              baseURL: chutesBaseUrl,
              models: {
                fast: chutesFastModel,
                quality: chutesQualityModel,
              },
            }
          : undefined,
    },
    costs,
    fallbackPricing: {
      modelName: fallbackModelName,
      promptTokensPerDollar: fallbackPromptTPD,
      completionTokensPerDollar: fallbackCompletionTPD,
    },
  };

  return configuration;
});
