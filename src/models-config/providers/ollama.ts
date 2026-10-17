import {
  ModelDefinition,
  ProviderAdapter,
  ProviderConfig,
  LlmProviderCosts,
} from '../types';
import { createProviderSettings, resolveProviderCost } from '../utils';

// --- Ollama (local models via the OpenAI-compatible endpoint) ---
// Ollama serves any locally pulled model, so these two entries are only
// defaults. Point OLLAMA_FAST_MODEL_NAME / OLLAMA_QUALITY_MODEL_NAME at
// whatever is actually pulled. The agent system binds tools on every call,
// so the chosen model must support tool calling.

export const OLLAMA_FAST: ModelDefinition = {
  id: 'gpt-oss:20b',
  cost: {
    // Runs on local hardware, so no per-token billing applies.
    promptTokensPerDollar: Number.POSITIVE_INFINITY,
    completionTokensPerDollar: Number.POSITIVE_INFINITY,
  },
  metadata: {
    name: 'GPT-OSS 20B (Local)',
    description: 'Local model served by Ollama, no API cost',
    costLabel: 'Very Cheap',
    isDefault: false,
    isRecommended: false,
    useFor: 'Local development and offline runs',
    maxContextLength: 128000,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const OLLAMA_QUALITY: ModelDefinition = {
  id: 'gpt-oss:120b',
  cost: {
    promptTokensPerDollar: Number.POSITIVE_INFINITY,
    completionTokensPerDollar: Number.POSITIVE_INFINITY,
  },
  metadata: {
    name: 'GPT-OSS 120B (Local)',
    description: 'Larger local model served by Ollama, no API cost',
    costLabel: 'Very Cheap',
    isDefault: false,
    isRecommended: false,
    useFor: 'Local runs that need stronger reasoning',
    maxContextLength: 128000,
    maxOutputTokens: 16384,
    supportsMedia: false,
  },
};

export const OLLAMA_SETTINGS = createProviderSettings({
  providerName: 'Ollama (Local)',
  models: [OLLAMA_FAST, OLLAMA_QUALITY],
  defaultFast: OLLAMA_FAST.id,
  defaultQuality: OLLAMA_QUALITY.id,
});

export const OllamaAdapter: ProviderAdapter = {
  providerId: 'ollama',
  settings: OLLAMA_SETTINGS,
  isEnabled(): boolean {
    // Opt-in only. Probing for a local daemon would silently enable a
    // provider on any machine that happens to be running Ollama.
    return !!process.env.OLLAMA_BASE_URL;
  },
  getConfig(this: ProviderAdapter): ProviderConfig | undefined {
    if (!this.isEnabled()) return undefined;
    const baseURL = process.env.OLLAMA_BASE_URL;
    // Ollama requires the field to be present but ignores its value. The
    // override exists for authenticated reverse proxies in front of it.
    const apiKey = process.env.OLLAMA_API_KEY || 'ollama';
    const fastModel =
      process.env.OLLAMA_FAST_MODEL_NAME || this.settings.models.fast;
    const qualityModel =
      process.env.OLLAMA_QUALITY_MODEL_NAME || this.settings.models.quality;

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
