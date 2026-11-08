import {
  DefaultProviderSettings,
  LlmCost,
  ModelDefinition,
  ModelMetadata,
} from './types';

interface CreateProviderSettingsOptions {
  providerName: string;
  models: ModelDefinition[];
  defaultFast: string;
  defaultQuality: string;
  defaultBest?: string;
}

export function createProviderSettings(
  options: CreateProviderSettingsOptions,
): DefaultProviderSettings {
  const { providerName, models, defaultFast, defaultQuality, defaultBest } =
    options;

  const costs: { [modelName: string]: LlmCost } = {};
  const metadata: { [modelName: string]: ModelMetadata } = {};

  for (const model of models) {
    costs[model.id] = model.cost;
    metadata[model.id] = model.metadata;
  }

  return {
    providerName,
    models: {
      fast: defaultFast,
      quality: defaultQuality,
      ...(defaultBest && { best: defaultBest }),
    },
    costs,
    metadata,
  };
}

export function resolveProviderCost(
  settings: DefaultProviderSettings,
  modelName: string,
): LlmCost {
  return (
    settings.costs[modelName] ||
    settings.costs[settings.models.fast] ||
    settings.costs[settings.models.quality]
  );
}
