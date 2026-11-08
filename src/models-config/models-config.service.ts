import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmConfiguration, DEFAULT_LLM_SETTINGS } from './llm.config';
import { ModelConfigDto } from './dto/model-config.dto';
import type { ModelGroup } from './types';

const MODEL_GROUPS: ModelGroup[] = ['fast', 'quality', 'best'];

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

      for (const category of MODEL_GROUPS) {
        const modelId = providerConfig.models[category];
        // Only the Claude providers have a best model.
        if (!modelId) continue;

        // If metadata exists, use it; otherwise create generic metadata for ENV-overridden models
        const metadata = providerMetadata.metadata[modelId];

        models.push({
          id: modelId,
          name: metadata?.name || this.extractModelName(modelId),
          provider: providerId,
          providerName: providerMetadata.providerName,
          category,
          isDefault: metadata?.isDefault ?? false,
          maxContextLength:
            metadata?.maxContextLength ||
            (category === 'fast' ? 128000 : 200000),
          supportsMedia: metadata?.supportsMedia ?? true,
          thinking: metadata?.thinking,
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
