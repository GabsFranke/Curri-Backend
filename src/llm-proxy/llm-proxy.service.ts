import {
  Injectable,
  Logger,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { LlmConfiguration } from '../config/llm.config'; // Adjusted path

// Removed old LlmConfig interface

@Injectable()
export class LlmProxyService {
  private readonly logger = new Logger(LlmProxyService.name);
  // Removed private llmConfig property

  constructor(private readonly configService: ConfigService) {
    // Constructor can be simplified or used to pre-validate full config if needed
    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');
    if (!llmFullConfig) {
      this.logger.error(
        'LLM configuration (llm) not found. LlmProxyService may not function.',
      );
    } else {
      if (!llmFullConfig.providers?.openai?.apiKey) {
        this.logger.warn('OpenAI API key is not configured.');
      }
      if (!llmFullConfig.providers?.gemini?.apiKey) {
        this.logger.warn('Gemini API key (GOOGLE_API_KEY) is not configured.');
      }
    }
  }

  getChatModel(
    modelGroup: 'fast' | 'quality',
    targetProviderName?: string, // Optional: allow specifying a provider
    overrideParams?: Partial<any>,
  ): BaseChatModel {
    this.logger.log(
      `Getting chat model for group: ${modelGroup}, target provider: ${
        targetProviderName || 'default'
      }`,
    );

    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');
    if (!llmFullConfig) {
      this.logger.error('LLM configuration is not loaded.');
      throw new InternalServerErrorException(
        'LLM configuration is not loaded.',
      );
    }

    const providerName = targetProviderName || llmFullConfig.defaultProvider;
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

    const defaultParams = {
      temperature: 0.7, // Common default
    };

    // Ensure modelName is part of finalParams for the constructor
    const finalParams = { ...defaultParams, ...overrideParams, modelName };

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
          model: geminiModelName, // Corrected parameter name
          apiKey: providerConfig.apiKey,
        });
      }
      // case 'anthropic': // Future
      //     return new ChatAnthropic({
      //         ...finalParams,
      //         anthropicApiKey: providerConfig.apiKey,
      //     });
      default:
        this.logger.error(`Unsupported LLM provider: ${providerName}`);
        throw new InternalServerErrorException(
          `Unsupported LLM provider: ${providerName}`,
        );
    }
  }

  // Placeholder for invoke method - to be detailed as per design
  invoke(): any {
    // Removed unused parameters
    this.logger.log('LlmProxyService invoke called (implementation pending)');
    // TODO: Implement actual LLM invocation logic, error handling, retries, cost calculation, logging
    return { response: 'LLM response placeholder' };
  }

  // Placeholder for embedding generation
  generateEmbedding(): number[] {
    // Removed unused parameters
    this.logger.log(
      `Generating embedding for task: RETRIEVAL_DOCUMENT (implementation pending)`, // Used a default value for logging
    );
    // TODO: Implement embedding generation using appropriate model
    const embedding: number[] = new Array<number>(768).fill(0.1); // Explicitly type the array
    return embedding;
  }
}
