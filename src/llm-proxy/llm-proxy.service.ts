import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';
import {
  DEFAULT_LLM_SETTINGS,
  LlmConfiguration,
  ModelMetadata,
} from '../models-config/llm.config';
import { LoggerService } from '../logger/logger.service';

export interface LlmModelConfig {
  temperature?: number;
  topP?: number;
  topK?: number;
  maxTokens?: number; // For OpenAI
  maxOutputTokens?: number; // For Gemini & Anthropic
  streaming?: boolean; // To enable streaming from the provider
  modelName?: string; // modelName is often part of the config passed to Langchain models
  model?: string; // For Gemini
  [key: string]: unknown; // Allow other specific model params, but prefer unknown over any
}

@Injectable()
export class LlmProxyService {
  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('llm-proxy');
    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');

    if (!llmFullConfig) {
      this.logger.error(
        'LLM configuration (llm) not found. LlmProxyService may not function.',
      );
      return;
    }

    // Log available providers
    const availableProviders = llmFullConfig.availableProviders;
    if (availableProviders.length === 0) {
      this.logger.error('No LLM providers are configured with valid API keys.');
    } else {
      this.logger.log(
        `Initialized with ${availableProviders.length} provider(s): ${availableProviders.join(', ')}`,
      );
    }

    // Log individual provider status
    const allProviders = ['openai', 'gemini', 'anthropic', 'chutes-glm', 'zai'];
    for (const provider of allProviders) {
      const providerConfig =
        llmFullConfig.providers[
          provider as keyof typeof llmFullConfig.providers
        ];
      if (!providerConfig) {
        this.logger.debug(`${provider}: Not configured`);
      } else if (!providerConfig.apiKey) {
        this.logger.warn(`${provider}: Missing API key`);
      } else if (
        (provider === 'chutes-glm' || provider === 'chutes-qwen') &&
        !providerConfig.baseURL
      ) {
        this.logger.warn(`${provider}: Missing base URL`);
      } else {
        this.logger.log(
          `${provider}: Configured with models [${providerConfig.models.fast}, ${providerConfig.models.quality}]`,
        );
      }
    }
  }

  getChatModel(
    modelGroup: 'fast' | 'quality',
    targetProviderName?: string, // Optional: allow specifying a provider
    overrideParams?: Partial<LlmModelConfig>,
  ): BaseChatModel {
    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');
    if (!llmFullConfig) {
      this.logger.error('LLM configuration is not loaded.');
      throw new InternalServerErrorException(
        'LLM configuration is not loaded.',
      );
    }

    const providerName =
      targetProviderName || llmFullConfig.availableProviders[0];

    this.logger.log(
      `Getting chat model for group: ${modelGroup}, provider: ${providerName}`,
    );

    const providerConfig =
      llmFullConfig.providers[
        providerName as keyof typeof llmFullConfig.providers
      ];

    if (!providerConfig || !providerConfig.apiKey) {
      this.logger.error(
        `API key for provider ${providerName} is not configured.`,
      );
      throw new InternalServerErrorException(
        `API key for provider ${providerName} is not configured.`,
      );
    }

    const modelName = providerConfig.models[modelGroup];
    if (!modelName) {
      this.logger.error(
        `Model name for group ${modelGroup} and provider ${providerName} is not configured.`,
      );
      throw new InternalServerErrorException(
        `Model name for group ${modelGroup} and provider ${providerName} is not configured.`,
      );
    }

    // Ensure modelName is part of finalParams for the constructor
    const finalParams = { ...overrideParams, modelName };

    // this.logger.debug('Final Params:', JSON.stringify(finalParams));

    switch (providerName) {
      case 'openai':
        return new ChatOpenAI({
          ...finalParams,
          openAIApiKey: providerConfig.apiKey,
        });
      case 'gemini': {
        // The ChatGoogleGenerativeAI constructor expects 'model' instead of 'modelName'
        // Ensure 'modelName' from finalParams is correctly mapped to 'model'
        const { modelName: geminiModelName, ...geminiRestParams } = finalParams;
        return new ChatGoogleGenerativeAI({
          ...geminiRestParams,
          model: geminiModelName,
          apiKey: providerConfig.apiKey,
        });
      }
      case 'anthropic':
        // If baseURL is configured, use ChatOpenAI for OpenAI-compatible endpoints
        if (providerConfig.baseURL) {
          this.logger.log(
            `Using ChatOpenAI for Anthropic with custom baseURL: ${providerConfig.baseURL}`,
          );
          return new ChatOpenAI({
            ...finalParams,
            openAIApiKey: providerConfig.apiKey,
            configuration: {
              baseURL: providerConfig.baseURL,
              apiKey: providerConfig.apiKey,
              timeout: 300000,
            },
          });
        }
        // Otherwise use native ChatAnthropic
        this.logger.log('Using native ChatAnthropic client');
        return new ChatAnthropic({
          ...finalParams,
          anthropicApiKey: providerConfig.apiKey,
        });
      case 'chutes-glm':
        // For Chutes (OpenAI-compatible endpoint)
        return new ChatOpenAI({
          ...finalParams,
          openAIApiKey: providerConfig.apiKey,
          configuration: {
            baseURL: providerConfig.baseURL,
            apiKey: providerConfig.apiKey,
            timeout: 300000,
          },
        });
      case 'zai':
        // For Z.AI (OpenAI-compatible endpoint)
        return new ChatOpenAI({
          ...finalParams,
          openAIApiKey: providerConfig.apiKey,
          configuration: {
            baseURL: providerConfig.baseURL,
            apiKey: providerConfig.apiKey,
            timeout: 300000,
          },
        });
      default:
        this.logger.error(`Unsupported LLM provider: ${providerName}`);
        throw new InternalServerErrorException(
          `Unsupported LLM provider: ${providerName}`,
        );
    }
  }

  getProviderName(targetProviderName?: string): string {
    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');
    if (!llmFullConfig) {
      this.logger.error('LLM configuration is not loaded.');
      throw new InternalServerErrorException(
        'LLM configuration is not loaded.',
      );
    }
    const resolvedProvider =
      targetProviderName || llmFullConfig.availableProviders[0];
    this.logger.debug(
      `getProviderName - input: ${targetProviderName}, resolved: ${resolvedProvider}`,
    );
    return resolvedProvider;
  }

  /**
   * Get all available providers
   */
  getAvailableProviders(): string[] {
    const llmConfig = this.configService.get<LlmConfiguration>('llm');
    return llmConfig?.availableProviders || [];
  }

  /**
   * Check if a specific provider is available
   */
  isProviderAvailable(provider: string): boolean {
    return this.getAvailableProviders().includes(provider);
  }

  getModelMetadata(modelId: string): ModelMetadata | undefined {
    for (const provider in DEFAULT_LLM_SETTINGS) {
      const settings =
        DEFAULT_LLM_SETTINGS[provider as keyof typeof DEFAULT_LLM_SETTINGS];
      if (settings.metadata[modelId]) {
        return settings.metadata[modelId];
      }
    }
    return undefined;
  }

  // Placeholder for invoke method - to be detailed as per design
  invoke(): unknown {
    this.logger.log('LlmProxyService invoke called (implementation pending)');
    // TODO: Implement actual LLM invocation logic, error handling, retries, cost calculation, logging
    return { response: 'LLM response placeholder' };
  }

  // Placeholder for embedding generation
  generateEmbedding(): number[] {
    this.logger.log(
      `Generating embedding for task: RETRIEVAL_DOCUMENT (implementation pending)`, // Used a default value for logging
    );
    // TODO: Implement embedding generation using appropriate model
    const embedding: number[] = new Array<number>(768).fill(0.1); // Explicitly type the array
    return embedding;
  }
}
