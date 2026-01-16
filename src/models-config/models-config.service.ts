import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmConfiguration, DEFAULT_LLM_SETTINGS } from './llm.config';
import { ModelConfigDto } from './dto/model-config.dto';

@Injectable()
export class ModelsConfigService {
  constructor(private configService: ConfigService) {}

  getAvailableModels(): ModelConfigDto[] {
    const llmConfig = this.configService.get<LlmConfiguration>('llm');

    if (!llmConfig) {
      return [];
    }

    const models: ModelConfigDto[] = [];

    // Iterate through available providers
    for (const providerId of llmConfig.availableProviders) {
      const providerConfig =
        llmConfig.providers[providerId as keyof typeof llmConfig.providers];
      if (!providerConfig) continue;

      // Get provider metadata from DEFAULT_LLM_SETTINGS
      const providerMetadata = this.getProviderMetadata(providerId);
      if (!providerMetadata) continue;

      // Add fast model
      const fastModelId = providerConfig.models.fast;
      const fastMetadata = providerMetadata.metadata[fastModelId];
      if (fastMetadata) {
        models.push({
          id: fastModelId,
          name: fastMetadata.name,
          provider: providerId,
          providerName: providerMetadata.providerName,
          description: fastMetadata.description,
          costLabel: fastMetadata.costLabel,
          category: 'fast',
          isDefault: fastMetadata.isDefault,
          isRecommended: fastMetadata.isRecommended,
          useFor: fastMetadata.useFor,
          maxContextLength: fastMetadata.maxContextLength,
          supportsMedia: fastMetadata.supportsMedia ?? true, // Default to true if not specified
        });
      }

      // Add quality model
      const qualityModelId = providerConfig.models.quality;
      const qualityMetadata = providerMetadata.metadata[qualityModelId];
      if (qualityMetadata) {
        models.push({
          id: qualityModelId,
          name: qualityMetadata.name,
          provider: providerId,
          providerName: providerMetadata.providerName,
          description: qualityMetadata.description,
          costLabel: qualityMetadata.costLabel,
          category: 'quality',
          isDefault: qualityMetadata.isDefault,
          isRecommended: qualityMetadata.isRecommended,
          useFor: qualityMetadata.useFor,
          maxContextLength: qualityMetadata.maxContextLength,
          supportsMedia: qualityMetadata.supportsMedia ?? true, // Default to true if not specified
        });
      }
    }

    return models;
  }

  private getProviderMetadata(providerId: string) {
    return (
      DEFAULT_LLM_SETTINGS[providerId as keyof typeof DEFAULT_LLM_SETTINGS] ||
      null
    );
  }
}
