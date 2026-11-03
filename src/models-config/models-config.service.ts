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

      // If metadata exists, use it; otherwise create generic metadata for ENV-overridden models
      models.push({
        id: fastModelId,
        name: fastMetadata?.name || this.extractModelName(fastModelId),
        provider: providerId,
        providerName: providerMetadata.providerName,
        description:
          fastMetadata?.description || 'Fast model for quick responses',
        costLabel: fastMetadata?.costLabel || 'Moderate',
        category: 'fast',
        isDefault: fastMetadata?.isDefault ?? false,
        isRecommended: fastMetadata?.isRecommended ?? false,
        useFor: fastMetadata?.useFor || 'Quick responses and routine tasks',
        maxContextLength: fastMetadata?.maxContextLength || 128000,
        supportsMedia: fastMetadata?.supportsMedia ?? true,
        thinking: fastMetadata?.thinking,
      });

      // Add quality model
      const qualityModelId = providerConfig.models.quality;
      const qualityMetadata = providerMetadata.metadata[qualityModelId];

      // If metadata exists, use it; otherwise create generic metadata for ENV-overridden models
      models.push({
        id: qualityModelId,
        name: qualityMetadata?.name || this.extractModelName(qualityModelId),
        provider: providerId,
        providerName: providerMetadata.providerName,
        description:
          qualityMetadata?.description ||
          'High-quality model for complex tasks',
        costLabel: qualityMetadata?.costLabel || 'Premium',
        category: 'quality',
        isDefault: qualityMetadata?.isDefault ?? false,
        isRecommended: qualityMetadata?.isRecommended ?? true,
        useFor:
          qualityMetadata?.useFor || 'Complex reasoning and content generation',
        maxContextLength: qualityMetadata?.maxContextLength || 200000,
        supportsMedia: qualityMetadata?.supportsMedia ?? true,
        thinking: qualityMetadata?.thinking,
      });
    }

    return models;
  }

  private getProviderMetadata(providerId: string) {
    return (
      DEFAULT_LLM_SETTINGS[providerId as keyof typeof DEFAULT_LLM_SETTINGS] ||
      null
    );
  }

  /**
   * Extract a human-readable name from a model ID
   * e.g., "us.anthropic.claude-sonnet-4-20250514-v1:0" -> "Claude Sonnet 4"
   */
  private extractModelName(modelId: string): string {
    // Remove provider prefixes and version suffixes
    let name = modelId
      .replace(
        /^(us\.|eu\.|ap\.)?(anthropic\.|amazon\.|meta\.|mistral\.)?/i,
        '',
      )
      .replace(/(-\d{8})?(-v\d+:\d+)?$/i, '')
      .replace(/[-_]/g, ' ');

    // Capitalize words
    name = name
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' ');

    return name || modelId;
  }
}
