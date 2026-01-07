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
  anthropic?: LlmProviderCosts;
  chutes?: LlmProviderCosts;
  'chutes-glm'?: LlmProviderCosts;
  'chutes-qwen'?: LlmProviderCosts;
  'chutes-deepseek'?: LlmProviderCosts;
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
    'chutes-glm'?: ProviderConfig & { baseURL: string };
    'chutes-qwen'?: ProviderConfig & { baseURL: string };
    'chutes-deepseek'?: ProviderConfig & { baseURL: string };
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
  anthropic: DefaultProviderSettings;
  'chutes-glm': DefaultProviderSettings;
  'chutes-qwen': DefaultProviderSettings;
  'chutes-deepseek': DefaultProviderSettings;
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
      fast: 'gemini-flash-latest',
      quality: 'gemini-2.5-pro',
    },
    costs: {
      'gemini-flash-latest': {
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
          completionTokensPerDollar: 66667, // $15/1M
        },
      ],
    },
    metadata: {
      'gemini-flash-latest': {
        name: 'Gemini Flash',
        description: 'Quick processing with excellent value',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Budget-friendly quick tasks and high-volume processing',
        maxContextLength: 200000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
      'gemini-2.5-pro': {
        name: 'Gemini Pro',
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
      fast: 'claude-haiku-4-5',
      quality: 'claude-sonnet-4-5',
    },
    costs: {
      'claude-haiku-4-5': {
        promptTokensPerDollar: 1000000, // $1 / 1M
        completionTokensPerDollar: 200000, // $5 / 1M
      },
      'claude-sonnet-4-5': [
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
    },
    metadata: {
      'claude-haiku-4-5': {
        name: 'Haiku 4.5',
        description: 'Efficient and reliable for everyday tasks',
        costLabel: 'Moderate',
        isRecommended: false,
        useFor: 'Balanced speed and quality for routine work',
        maxContextLength: 200000,
        maxOutputTokens: 16384,
        supportsMedia: true,
      },
      'claude-sonnet-4-5': {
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
  'chutes-glm': {
    providerName: 'Chutes (GLM)',
    models: {
      fast: 'zai-org/GLM-4.5',
      quality: 'zai-org/GLM-4.7',
    },
    costs: {
      'zai-org/GLM-4.5': {
        promptTokensPerDollar: 2857143, // $0.35/1M
        completionTokensPerDollar: 645161, // $1.55/1M
      },
      'zai-org/GLM-4.7': {
        promptTokensPerDollar: 2500000, // $0.40/1M
        completionTokensPerDollar: 571429, // $1.75/1M
      },
    },
    metadata: {
      'zai-org/GLM-4.5': {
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
      'zai-org/GLM-4.7': {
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
    },
  },
  'chutes-qwen': {
    providerName: 'Chutes (Qwen)',
    models: {
      fast: 'Qwen/Qwen3-235B-A22B-Thinking-2507',
      quality: 'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8',
    },
    costs: {
      'Qwen/Qwen3-235B-A22B-Thinking-2507': {
        promptTokensPerDollar: 9090909, // $0.11/1M
        completionTokensPerDollar: 1666667, // $0.60/1M
      },
      'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8': {
        promptTokensPerDollar: 4545455, // $0.22/1M
        completionTokensPerDollar: 1052632, // $0.95/1M
      },
    },
    metadata: {
      'Qwen/Qwen3-235B-A22B-Thinking-2507': {
        name: 'Qwen3 Thinking',
        description: 'Good quality and economical',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Cost-effective quality for complex tasks',
        maxContextLength: 262144,
        maxOutputTokens: 16384,
        supportsMedia: false,
      },
      'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8': {
        name: 'Qwen3 Coder',
        description: 'Good quality and economical',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Affordable quality for complex tasks',
        maxContextLength: 262144,
        maxOutputTokens: 16384,
        supportsMedia: false,
      },
    },
  },
  'chutes-deepseek': {
    providerName: 'Chutes (DeepSeek)',
    models: {
      fast: 'deepseek-ai/DeepSeek-V3.2',
      quality: 'deepseek-ai/DeepSeek-V3.2-Speciale',
    },
    costs: {
      'deepseek-ai/DeepSeek-V3.2': {
        promptTokensPerDollar: 3703704, // $0.27/1M
        completionTokensPerDollar: 2439024, // $0.41/1M
      },
      'deepseek-ai/DeepSeek-V3.2-Speciale': {
        promptTokensPerDollar: 3703704, // $0.27/1M
        completionTokensPerDollar: 2439024, // $0.41/1M
      },
    },
    metadata: {
      'deepseek-ai/DeepSeek-V3.2': {
        name: 'DeepSeek',
        description: 'Advanced reasoning and economical',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Cost-effective quality for complex tasks',
        maxContextLength: 163840,
        maxOutputTokens: 16384,
        supportsMedia: false,
      },
      'deepseek-ai/DeepSeek-V3.2-Speciale': {
        name: 'DeepSeek Speciale',
        description: 'Sophisticated analysis and economical',
        costLabel: 'Very Cheap',
        isRecommended: false,
        useFor: 'Affordable quality for complex tasks',
        maxContextLength: 163840,
        maxOutputTokens: 16384,
        supportsMedia: false,
      },
    },
  },
};

export default registerAs('llm', (): LlmConfiguration => {
  const openAiApiKey = process.env.OPENAI_API_KEY;
  const googleApiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY; // Prefer GOOGLE_API_KEY
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  const anthropicBaseUrl = process.env.ANTHROPIC_BASE_URL;
  const chutesApiKey = process.env.CHUTES_API_KEY;
  const chutesBaseUrl = process.env.CHUTES_BASE_URL;

  // Build list of available providers based on API keys
  const availableProviders: string[] = [];
  if (openAiApiKey) availableProviders.push('openai');
  if (googleApiKey) availableProviders.push('gemini');
  if (anthropicApiKey) availableProviders.push('anthropic');
  if (chutesApiKey && chutesBaseUrl) {
    availableProviders.push('chutes-glm');
    availableProviders.push('chutes-qwen');
    availableProviders.push('chutes-deepseek');
  }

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

  const chutesGlmFastModel =
    process.env.CHUTES_GLM_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS['chutes-glm'].models.fast;
  const chutesGlmQualityModel =
    process.env.CHUTES_GLM_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS['chutes-glm'].models.quality;
  const chutesQwenFastModel =
    process.env.CHUTES_QWEN_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS['chutes-qwen'].models.fast;
  const chutesQwenQualityModel =
    process.env.CHUTES_QWEN_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS['chutes-qwen'].models.quality;
  const chutesDeepseekFastModel =
    process.env.CHUTES_DEEPSEEK_FAST_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS['chutes-deepseek'].models.fast;
  const chutesDeepseekQualityModel =
    process.env.CHUTES_DEEPSEEK_QUALITY_MODEL_NAME ||
    DEFAULT_LLM_SETTINGS['chutes-deepseek'].models.quality;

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

  if (anthropicApiKey) {
    costs.anthropic = {
      [anthropicFastModel]:
        DEFAULT_LLM_SETTINGS.anthropic.costs[anthropicFastModel] ||
        DEFAULT_LLM_SETTINGS.anthropic.costs[
          DEFAULT_LLM_SETTINGS.anthropic.models.fast
        ],
      [anthropicQualityModel]:
        DEFAULT_LLM_SETTINGS.anthropic.costs[anthropicQualityModel] ||
        DEFAULT_LLM_SETTINGS.anthropic.costs[
          DEFAULT_LLM_SETTINGS.anthropic.models.quality
        ],
      // Add aliases with periods for Anthropic SDK response metadata compatibility
      // The SDK returns model names with periods (e.g., claude-sonnet-4.5) but we configure with hyphens
      'claude-haiku-4.5':
        DEFAULT_LLM_SETTINGS.anthropic.costs['claude-haiku-4-5'],
      'claude-sonnet-4.5':
        DEFAULT_LLM_SETTINGS.anthropic.costs['claude-sonnet-4-5'],
    };
  }

  if (chutesApiKey && chutesBaseUrl) {
    costs['chutes-glm'] = {
      [chutesGlmFastModel]:
        DEFAULT_LLM_SETTINGS['chutes-glm'].costs[chutesGlmFastModel] ||
        DEFAULT_LLM_SETTINGS['chutes-glm'].costs[
          DEFAULT_LLM_SETTINGS['chutes-glm'].models.fast
        ],
      [chutesGlmQualityModel]:
        DEFAULT_LLM_SETTINGS['chutes-glm'].costs[chutesGlmQualityModel] ||
        DEFAULT_LLM_SETTINGS['chutes-glm'].costs[
          DEFAULT_LLM_SETTINGS['chutes-glm'].models.quality
        ],
    };
    costs['chutes-qwen'] = {
      [chutesQwenFastModel]:
        DEFAULT_LLM_SETTINGS['chutes-qwen'].costs[chutesQwenFastModel] ||
        DEFAULT_LLM_SETTINGS['chutes-qwen'].costs[
          DEFAULT_LLM_SETTINGS['chutes-qwen'].models.fast
        ],
      [chutesQwenQualityModel]:
        DEFAULT_LLM_SETTINGS['chutes-qwen'].costs[chutesQwenQualityModel] ||
        DEFAULT_LLM_SETTINGS['chutes-qwen'].costs[
          DEFAULT_LLM_SETTINGS['chutes-qwen'].models.quality
        ],
    };
    costs['chutes-deepseek'] = {
      [chutesDeepseekFastModel]:
        DEFAULT_LLM_SETTINGS['chutes-deepseek'].costs[
          chutesDeepseekFastModel
        ] ||
        DEFAULT_LLM_SETTINGS['chutes-deepseek'].costs[
          DEFAULT_LLM_SETTINGS['chutes-deepseek'].models.fast
        ],
      [chutesDeepseekQualityModel]:
        DEFAULT_LLM_SETTINGS['chutes-deepseek'].costs[
          chutesDeepseekQualityModel
        ] ||
        DEFAULT_LLM_SETTINGS['chutes-deepseek'].costs[
          DEFAULT_LLM_SETTINGS['chutes-deepseek'].models.quality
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
            ...(anthropicBaseUrl && { baseURL: anthropicBaseUrl }),
            models: {
              fast: anthropicFastModel,
              quality: anthropicQualityModel,
            },
          }
        : undefined,
      'chutes-glm':
        chutesApiKey && chutesBaseUrl
          ? {
              apiKey: chutesApiKey,
              baseURL: chutesBaseUrl,
              models: {
                fast: chutesGlmFastModel,
                quality: chutesGlmQualityModel,
              },
            }
          : undefined,
      'chutes-qwen':
        chutesApiKey && chutesBaseUrl
          ? {
              apiKey: chutesApiKey,
              baseURL: chutesBaseUrl,
              models: {
                fast: chutesQwenFastModel,
                quality: chutesQwenQualityModel,
              },
            }
          : undefined,
      'chutes-deepseek':
        chutesApiKey && chutesBaseUrl
          ? {
              apiKey: chutesApiKey,
              baseURL: chutesBaseUrl,
              models: {
                fast: chutesDeepseekFastModel,
                quality: chutesDeepseekQualityModel,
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
