export interface LlmSimpleCost {
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
  /** Prompt cache reads; without it they bill at the full prompt rate. */
  cacheReadTokensPerDollar?: number;
  /** Prompt cache writes with the 5-minute TTL; without it, 1.25x prompt. */
  cacheWriteTokensPerDollar?: number;
}

export interface LlmTieredCost {
  upTo: number; // Max prompt tokens for this tier
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
  /** Prompt cache reads; without it they bill at the full prompt rate. */
  cacheReadTokensPerDollar?: number;
  /** Prompt cache writes with the 5-minute TTL; without it, 1.25x prompt. */
  cacheWriteTokensPerDollar?: number;
}

export type LlmCost = LlmSimpleCost | LlmTieredCost[];

export function isTieredCost(cost: LlmCost): cost is LlmTieredCost[] {
  return Array.isArray(cost);
}

export interface LlmProviderCosts {
  [modelName: string]: LlmCost;
}

export interface AllLlmProviderCosts {
  openai?: LlmProviderCosts;
  gemini?: LlmProviderCosts;
  anthropic?: LlmProviderCosts;
  bedrock?: LlmProviderCosts;
  'bedrock-glm'?: LlmProviderCosts;
  chutes?: LlmProviderCosts;
  'chutes-glm'?: LlmProviderCosts;
  zai?: LlmProviderCosts;
  ollama?: LlmProviderCosts;
  // Add other providers as needed
}

/** The model levels a user can pick: fast, quality (shown as Standard) and best. */
export type ModelGroup = 'fast' | 'quality' | 'best';

export interface ModelMapping {
  fast: string;
  quality: string;
  /** Only the Claude providers have a best model. */
  best?: string;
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
    bedrock?: ProviderConfig;
    'bedrock-glm'?: ProviderConfig;
    chutes?: ProviderConfig & { baseURL: string }; // Chutes requires baseURL
    'chutes-glm'?: ProviderConfig & { baseURL: string };
    'chutes-qwen'?: ProviderConfig & { baseURL: string };
    'chutes-deepseek'?: ProviderConfig & { baseURL: string };
    zai?: ProviderConfig & { baseURL: string };
    ollama?: ProviderConfig & { baseURL: string };
  };
  costs: AllLlmProviderCosts;
  fallbackPricing: FallbackPricing; // Configurable fallback pricing
}

export type ThinkingLevel =
  'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'on';

export const THINKING_LEVELS: ThinkingLevel[] = [
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'on',
];

// --- Default Settings Object ---
export interface ModelMetadata {
  name: string; // Display name
  isDefault?: boolean; // Whether this is the default model for its category
  maxContextLength: number; // Maximum context window size in tokens
  maxOutputTokens: number; // Maximum number of tokens to generate in a response
  supportsMedia?: boolean; // Whether this model supports image/PDF inputs (default: true for most models)
  /** The thinking levels the user can pick; absent when the model has no thinking control. */
  thinking?: { levels: ThinkingLevel[]; default: ThinkingLevel };
}

export interface DefaultProviderSettings {
  providerName: string; // Display name for the provider
  models: {
    fast: string;
    quality: string;
    best?: string;
  };
  costs: {
    [modelName: string]: LlmCost;
  };
  metadata: {
    [modelName: string]: ModelMetadata;
  };
}

// --- New Model-Centric Interface ---
export interface ModelDefinition {
  id: string;
  cost: LlmCost;
  metadata: ModelMetadata;
}

export interface ProviderAdapter {
  providerId: string;
  settings: DefaultProviderSettings;
  /**
   * Returns true if the provider is enabled (e.g. API key is present)
   */
  isEnabled(): boolean;
  /**
   * Returns the configuration object for this provider, or undefined if disabled.
   */
  getConfig(): ProviderConfig | undefined;
  /**
   * Returns the costs for this provider's models.
   */
  getCosts(): LlmProviderCosts;
}
