import { registerAs } from '@nestjs/config';

// --- Configuration Interfaces ---
export interface LlmCost {
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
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

export interface LlmConfiguration {
  defaultProvider: string; // Allow string for future providers
  providers: {
    openai?: ProviderConfig;
    gemini?: ProviderConfig;
    anthropic?: ProviderConfig;
    chutes?: ProviderConfig & { baseURL: string }; // Chutes requires baseURL
  };
  costs: AllLlmProviderCosts;
}

// --- Default Settings Object ---
// DefaultModelDetail interface removed as it's equivalent to LlmCost
interface DefaultProviderSettings {
  models: {
    fast: string;
    quality: string;
  };
  costs: {
    [modelName: string]: LlmCost;
  };
}

const DEFAULT_LLM_SETTINGS: {
  openai: DefaultProviderSettings;
  gemini: DefaultProviderSettings;
  chutes: DefaultProviderSettings;
} = {
  openai: {
    models: {
      fast: 'gpt-3.5-turbo',
      quality: 'gpt-4o',
    },
    costs: {
      'gpt-3.5-turbo': {
        promptTokensPerDollar: 1000000,
        completionTokensPerDollar: 500000,
      },
      'gpt-4o': {
        promptTokensPerDollar: 200000, // Example: $5/1M
        completionTokensPerDollar: 66666, // Example: $15/1M
      },
    },
  },
  gemini: {
    models: {
      fast: 'gemini-2.5-flash-lite-preview-06-17',
      // quality: 'gemini-2.5-flash',
      quality: 'gemini-2.5-pro',
    },
    costs: {
      'gemini-2.5-flash-lite-preview-06-17': {
        promptTokensPerDollar: 13981013.33,
        completionTokensPerDollar: 3495253.33,
      },
      'gemini-2.5-pro': {
        promptTokensPerDollar: 10485760,
        completionTokensPerDollar: 2621440,
      },
    },
  },
  chutes: {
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
        promptTokensPerDollar: 5000000,
        completionTokensPerDollar: 2500000,
      },
    },
  },
};

export default registerAs('llm', (): LlmConfiguration => {
  const defaultProvider = process.env.DEFAULT_LLM_PROVIDER || 'gemini';

  const openAiApiKey = process.env.OPENAI_API_KEY;
  const googleApiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY; // Prefer GOOGLE_API_KEY
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  const chutesApiKey = process.env.CHUTES_API_KEY;
  const chutesBaseUrl = process.env.CHUTES_BASE_URL;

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
    process.env.ANTHROPIC_FAST_MODEL_NAME || 'claude-3-haiku-20240307';
  const anthropicQualityModel =
    process.env.ANTHROPIC_QUALITY_MODEL_NAME || 'claude-3-5-sonnet-20241022';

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
      [openaiFastModel]: {
        promptTokensPerDollar: parseFloat(
          process.env.OPENAI_FAST_MODEL_PROMPT_TPD || // Generic env var for fast model
            (
              DEFAULT_LLM_SETTINGS.openai.costs[openaiFastModel]
                ?.promptTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.openai.costs[
                DEFAULT_LLM_SETTINGS.openai.models.fast
              ].promptTokensPerDollar
            ).toString(),
        ),
        completionTokensPerDollar: parseFloat(
          process.env.OPENAI_FAST_MODEL_COMPLETION_TPD ||
            (
              DEFAULT_LLM_SETTINGS.openai.costs[openaiFastModel]
                ?.completionTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.openai.costs[
                DEFAULT_LLM_SETTINGS.openai.models.fast
              ].completionTokensPerDollar
            ).toString(),
        ),
      },
      [openaiQualityModel]: {
        promptTokensPerDollar: parseFloat(
          process.env.OPENAI_QUALITY_MODEL_PROMPT_TPD || // Generic env var for quality model
            (
              DEFAULT_LLM_SETTINGS.openai.costs[openaiQualityModel]
                ?.promptTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.openai.costs[
                DEFAULT_LLM_SETTINGS.openai.models.quality
              ].promptTokensPerDollar
            ).toString(),
        ),
        completionTokensPerDollar: parseFloat(
          process.env.OPENAI_QUALITY_MODEL_COMPLETION_TPD ||
            (
              DEFAULT_LLM_SETTINGS.openai.costs[openaiQualityModel]
                ?.completionTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.openai.costs[
                DEFAULT_LLM_SETTINGS.openai.models.quality
              ].completionTokensPerDollar
            ).toString(),
        ),
      },
    };
  }

  if (googleApiKey) {
    costs.gemini = {
      [geminiFastModel]: {
        promptTokensPerDollar: parseFloat(
          process.env.GEMINI_FAST_MODEL_PROMPT_TPD ||
            (
              DEFAULT_LLM_SETTINGS.gemini.costs[geminiFastModel]
                ?.promptTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.gemini.costs[
                DEFAULT_LLM_SETTINGS.gemini.models.fast
              ].promptTokensPerDollar
            ).toString(),
        ),
        completionTokensPerDollar: parseFloat(
          process.env.GEMINI_FAST_MODEL_COMPLETION_TPD ||
            (
              DEFAULT_LLM_SETTINGS.gemini.costs[geminiFastModel]
                ?.completionTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.gemini.costs[
                DEFAULT_LLM_SETTINGS.gemini.models.fast
              ].completionTokensPerDollar
            ).toString(),
        ),
      },
      [geminiQualityModel]: {
        promptTokensPerDollar: parseFloat(
          process.env.GEMINI_QUALITY_MODEL_PROMPT_TPD ||
            (
              DEFAULT_LLM_SETTINGS.gemini.costs[geminiQualityModel]
                ?.promptTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.gemini.costs[
                DEFAULT_LLM_SETTINGS.gemini.models.quality
              ].promptTokensPerDollar
            ).toString(),
        ),
        completionTokensPerDollar: parseFloat(
          process.env.GEMINI_QUALITY_MODEL_COMPLETION_TPD ||
            (
              DEFAULT_LLM_SETTINGS.gemini.costs[geminiQualityModel]
                ?.completionTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.gemini.costs[
                DEFAULT_LLM_SETTINGS.gemini.models.quality
              ].completionTokensPerDollar
            ).toString(),
        ),
      },
    };
  }

  if (chutesApiKey && chutesBaseUrl) {
    costs.chutes = {
      [chutesFastModel]: {
        promptTokensPerDollar: parseFloat(
          process.env.CHUTES_FAST_MODEL_PROMPT_TPD ||
            (
              DEFAULT_LLM_SETTINGS.chutes.costs[chutesFastModel]
                ?.promptTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.chutes.costs[
                DEFAULT_LLM_SETTINGS.chutes.models.fast
              ].promptTokensPerDollar
            ).toString(),
        ),
        completionTokensPerDollar: parseFloat(
          process.env.CHUTES_FAST_MODEL_COMPLETION_TPD ||
            (
              DEFAULT_LLM_SETTINGS.chutes.costs[chutesFastModel]
                ?.completionTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.chutes.costs[
                DEFAULT_LLM_SETTINGS.chutes.models.fast
              ].completionTokensPerDollar
            ).toString(),
        ),
      },
      [chutesQualityModel]: {
        promptTokensPerDollar: parseFloat(
          process.env.CHUTES_QUALITY_MODEL_PROMPT_TPD ||
            (
              DEFAULT_LLM_SETTINGS.chutes.costs[chutesQualityModel]
                ?.promptTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.chutes.costs[
                DEFAULT_LLM_SETTINGS.chutes.models.quality
              ].promptTokensPerDollar
            ).toString(),
        ),
        completionTokensPerDollar: parseFloat(
          process.env.CHUTES_QUALITY_MODEL_COMPLETION_TPD ||
            (
              DEFAULT_LLM_SETTINGS.chutes.costs[chutesQualityModel]
                ?.completionTokensPerDollar ||
              DEFAULT_LLM_SETTINGS.chutes.costs[
                DEFAULT_LLM_SETTINGS.chutes.models.quality
              ].completionTokensPerDollar
            ).toString(),
        ),
      },
    };
  }

  const configuration: LlmConfiguration = {
    defaultProvider,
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
  };

  return configuration;
});
