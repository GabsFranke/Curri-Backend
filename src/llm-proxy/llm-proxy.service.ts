import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatBedrockConverse } from '@langchain/aws';
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
  ValidationException,
} from '@aws-sdk/client-bedrock-runtime';
import {
  DEFAULT_LLM_SETTINGS,
  LlmConfiguration,
  ModelMetadata,
} from '../models-config/llm.config';
import { LoggerService } from '../logger/logger.service';
import type { ModelGroup } from '../models-config/types';
import { detectQuotaError } from './quota-detection.util';
import { NotificationService } from './notification.service';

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

/** The Bedrock model embeddings are made with when Ollama is not set up. */
export const EMBEDDING_MODEL_ID = 'cohere.embed-english-v3';

/**
 * Width of the profile embedding columns. Both profile_item_versions and the
 * chunked table declare vector(1024), so an embedding of any other size cannot
 * be stored and is rejected before it reaches the database.
 */
export const EMBEDDING_DIMENSIONS = 1024;

/** Texts per embedding request: Bedrock's Cohere Embed v3 rejects more than 96. */
export const EMBEDDING_BATCH_SIZE = 96;

/**
 * Longest text Bedrock accepts for Cohere Embed v3: a longer one fails the
 * whole request with a ValidationException ("expected maxLength: 2048")
 * instead of being shortened by `truncate: 'END'`, so texts are cut to it.
 * Texts sent to Ollama are cut the same way.
 */
export const EMBEDDING_MAX_TEXT_LENGTH = 2048;

/**
 * An embedding request failed for a reason other than the texts it sent:
 * the provider not configured or refusing the credentials, throttling or
 * service errors that outlasted the retries, a model of the wrong width, or
 * a malformed response. Other texts would fail the same way for now. A
 * request the provider rejected as invalid (a Bedrock ValidationException,
 * an Ollama 400, 413 or 422) fails with a plain Error instead.
 */
export class EmbeddingUnavailableError extends Error {
  override readonly name = 'EmbeddingUnavailableError';
}

/** An Ollama embeddings request that answered with an error status. */
class OllamaEmbeddingHttpError extends Error {
  override readonly name = 'OllamaEmbeddingHttpError';

  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`Ollama embeddings request failed (${status}): ${detail}`);
  }

  /** The request itself was refused (bad or oversized input), not the service. */
  get rejectsTexts(): boolean {
    return this.status === 400 || this.status === 413 || this.status === 422;
  }

  /** Worth another try: throttled or a server error. */
  get retryable(): boolean {
    return this.status === 429 || this.status >= 500;
  }
}

/** Where embeddings come from ({@link LlmProxyService} `getEmbeddingProvider`). */
type EmbeddingProvider =
  | { kind: 'ollama'; baseURL: string; apiKey: string; model: string }
  | { kind: 'bedrock'; model: string };

/**
 * The first {@link EMBEDDING_MAX_TEXT_LENGTH} UTF-16 code units of `text`,
 * without a high surrogate left alone at the cut.
 */
function capEmbeddingText(text: string): string {
  if (text.length <= EMBEDDING_MAX_TEXT_LENGTH) {
    return text;
  }
  const cut = text.slice(0, EMBEDDING_MAX_TEXT_LENGTH);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

@Injectable()
export class LlmProxyService {
  private fallbackProvider: string | null = null;
  private primaryProvider: string | null = null;
  private bedrockClient: BedrockRuntimeClient;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
    private readonly notificationService: NotificationService,
  ) {
    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');

    if (!llmFullConfig) {
      this.logger.error(
        'LLM configuration (llm) not found. LlmProxyService may not function.',
      );
      return;
    }

    // Initialize Bedrock client for embedding generation
    const bedrockConfig: {
      region: string;
      credentials?: {
        accessKeyId: string;
        secretAccessKey: string;
        sessionToken?: string;
      };
    } = {
      region: process.env.AWS_REGION || 'us-east-1',
    };

    // If bearer token is provided, use it
    if (process.env.AWS_BEARER_TOKEN_BEDROCK) {
      bedrockConfig.credentials = {
        accessKeyId: 'BEARER_TOKEN',
        secretAccessKey: 'BEARER_TOKEN',
        sessionToken: process.env.AWS_BEARER_TOKEN_BEDROCK,
      };
    }
    // Otherwise, AWS SDK will automatically use credentials from environment
    // (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, or AWS_PROFILE)

    this.bedrockClient = new BedrockRuntimeClient(bedrockConfig);

    // Set primary and fallback providers
    this.primaryProvider = llmFullConfig.availableProviders[0] || null;
    this.fallbackProvider = this.determineFallbackProvider(llmFullConfig);

    if (this.primaryProvider) {
      this.logger.log(`Primary LLM provider: ${this.primaryProvider}`);
    }
    if (this.fallbackProvider) {
      this.logger.log(`Fallback LLM provider: ${this.fallbackProvider}`);
    } else {
      this.logger.warn('No fallback provider configured');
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
    const allProviders = [
      'openai',
      'gemini',
      'anthropic',
      'bedrock',
      'chutes-glm',
      'zai',
      'ollama',
    ];
    for (const provider of allProviders) {
      const providerConfig =
        llmFullConfig.providers[
          provider as keyof typeof llmFullConfig.providers
        ];
      if (!providerConfig) {
        this.logger.debug(`${provider}: Not configured`);
      } else if (provider === 'bedrock') {
        // Bedrock uses AWS credentials, not API key
        this.logger.log(
          `${provider}: Configured with models [${providerConfig.models.fast}, ${providerConfig.models.quality}]`,
        );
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

  /**
   * Determine fallback provider based on configuration
   * Priority: zai > gemini > anthropic > openai
   */
  private determineFallbackProvider(
    llmConfig: LlmConfiguration,
  ): string | null {
    const availableProviders = llmConfig.availableProviders;

    // If only one provider, no fallback
    if (availableProviders.length <= 1) {
      return null;
    }

    // Preferred fallback order (excluding primary)
    const fallbackPriority = ['zai', 'gemini', 'anthropic', 'openai'];
    const primary = availableProviders[0];

    for (const provider of fallbackPriority) {
      if (provider !== primary && availableProviders.includes(provider)) {
        return provider;
      }
    }

    // If no preferred fallback, use second available provider
    return availableProviders[1] || null;
  }

  /**
   * Get the configured fallback provider name
   */
  getFallbackProvider(): string | null {
    return this.fallbackProvider;
  }

  /**
   * Resolve a *preferred* provider to one that is actually configured.
   *
   * Some internal tasks have a provider they would rather use, but no hard
   * requirement for it. getChatModel throws for a provider that is not
   * configured, which is right when the caller asked for one specifically and
   * wrong for a preference: it turns an unconfigured optional provider into a
   * failed request. A deployment running only a local model, for example, has
   * no Gemini to summarise with, but any configured provider will do.
   */
  resolvePreferredProvider(preferred: string): string | undefined {
    const llmFullConfig = this.configService.get<LlmConfiguration>('llm');
    if (!llmFullConfig) return undefined;

    if (llmFullConfig.availableProviders.includes(preferred)) {
      return preferred;
    }

    const substitute = llmFullConfig.availableProviders[0];
    if (substitute) {
      this.logger.log(
        `Preferred provider ${preferred} is not configured, using ${substitute}.`,
      );
    }
    return substitute;
  }

  /**
   * Check if an error is a quota error and handle fallback
   */
  handleQuotaError(
    error: unknown,
    provider: string,
    context?: { userId?: string; taskId?: string },
  ): { shouldFallback: boolean; fallbackProvider: string | null } {
    const quotaError = detectQuotaError(error, provider);

    if (!quotaError.isQuotaError) {
      return { shouldFallback: false, fallbackProvider: null };
    }

    // Log and notify about quota error
    this.notificationService.notifyQuotaError(
      quotaError,
      this.fallbackProvider || undefined,
      context,
    );

    // Return fallback decision
    return {
      shouldFallback: !!this.fallbackProvider,
      fallbackProvider: this.fallbackProvider,
    };
  }

  getChatModel(
    modelGroup: ModelGroup,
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

    // Distinguish "none configured" from "that one is not configured": the
    // generic message names an undefined provider and reads like a bug rather
    // than a setup step that was missed.
    if (!providerName) {
      this.logger.error('No LLM provider is configured.');
      throw new InternalServerErrorException(
        'No LLM provider is configured. Set OLLAMA_BASE_URL to use a local ' +
          'model, or supply an API key such as OPENAI_API_KEY or ' +
          'GEMINI_API_KEY. See the README for details.',
      );
    }

    this.logger.log(
      `Getting chat model for group: ${modelGroup}, provider: ${providerName}`,
    );

    const providerConfig =
      llmFullConfig.providers[
        providerName as keyof typeof llmFullConfig.providers
      ];

    if (!providerConfig) {
      this.logger.error(`Provider ${providerName} is not configured.`);
      throw new InternalServerErrorException(
        `Provider ${providerName} is not configured.`,
      );
    }

    // Bedrock providers don't use apiKey, they use AWS credentials.
    // Ollama serves local models and ignores the key entirely.
    if (
      providerName !== 'bedrock' &&
      providerName !== 'bedrock-glm' &&
      providerName !== 'ollama' &&
      !providerConfig.apiKey
    ) {
      this.logger.error(
        `API key for provider ${providerName} is not configured.`,
      );
      throw new InternalServerErrorException(
        `API key for provider ${providerName} is not configured.`,
      );
    }

    let modelName = providerConfig.models[modelGroup];
    if (!modelName && modelGroup === 'best') {
      // Providers without a best model (GLM, OpenAI, Gemini, Ollama) serve the
      // quality model instead, so a Best request still works on them and on
      // the quota fallback provider. Debug, not warn: Curri builds the
      // fallback model for every Best chat, and GLM is the fallback in prod.
      this.logger.debug(
        `Provider ${providerName} has no best model, using its quality model.`,
      );
      modelName = providerConfig.models.quality;
    }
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
          apiKey: providerConfig.apiKey,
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
            apiKey: providerConfig.apiKey,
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
      case 'bedrock': {
        // AWS Bedrock uses ChatBedrockConverse
        const { modelName: bedrockModelName, ...bedrockRestParams } =
          finalParams;
        this.logger.log(
          `Using ChatBedrockConverse for ${providerName} with model: ${bedrockModelName}`,
        );

        // Build configuration based on available credentials
        const bedrockConfig: Record<string, unknown> = {
          ...bedrockRestParams,
          model: bedrockModelName,
          region: process.env.AWS_REGION || 'us-east-1',
        };

        // If bearer token is provided, use it
        if (process.env.AWS_BEARER_TOKEN_BEDROCK) {
          // Bearer token authentication
          bedrockConfig.credentials = {
            accessKeyId: 'BEARER_TOKEN',
            secretAccessKey: 'BEARER_TOKEN',
            sessionToken: process.env.AWS_BEARER_TOKEN_BEDROCK,
          };
        }
        // Otherwise, AWS SDK will automatically use credentials from environment
        // (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, or AWS_PROFILE)

        return new ChatBedrockConverse(bedrockConfig);
      }
      case 'bedrock-glm': {
        // AWS Bedrock GLM models use ChatBedrockConverse
        const { modelName: bedrockGlmModelName, ...bedrockGlmRestParams } =
          finalParams;
        this.logger.log(
          `Using ChatBedrockConverse for ${providerName} with model: ${bedrockGlmModelName}`,
        );

        // Build configuration based on available credentials
        const bedrockGlmConfig: Record<string, unknown> = {
          ...bedrockGlmRestParams,
          model: bedrockGlmModelName,
          region: process.env.AWS_REGION || 'us-east-1',
        };

        // If bearer token is provided, use it
        if (process.env.AWS_BEARER_TOKEN_BEDROCK) {
          // Bearer token authentication
          bedrockGlmConfig.credentials = {
            accessKeyId: 'BEARER_TOKEN',
            secretAccessKey: 'BEARER_TOKEN',
            sessionToken: process.env.AWS_BEARER_TOKEN_BEDROCK,
          };
        }
        // Otherwise, AWS SDK will automatically use credentials from environment
        // (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, or AWS_PROFILE)

        return new ChatBedrockConverse(bedrockGlmConfig);
      }
      case 'chutes-glm':
        // For Chutes (OpenAI-compatible endpoint)
        return new ChatOpenAI({
          ...finalParams,
          apiKey: providerConfig.apiKey,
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
          apiKey: providerConfig.apiKey,
          configuration: {
            baseURL: providerConfig.baseURL,
            apiKey: providerConfig.apiKey,
            timeout: 300000,
          },
        });
      case 'ollama': {
        // Ollama exposes an OpenAI-compatible endpoint at <host>/v1, so it
        // needs no dedicated client. The key is required by the OpenAI SDK
        // but ignored by Ollama.
        const ollamaApiKey = providerConfig.apiKey || 'ollama';
        this.logger.log(
          `Using ChatOpenAI for Ollama at ${providerConfig.baseURL} with model: ${modelName}`,
        );
        return new ChatOpenAI({
          ...finalParams,
          apiKey: ollamaApiKey,
          configuration: {
            baseURL: providerConfig.baseURL,
            apiKey: ollamaApiKey,
            timeout: 300000,
          },
        });
      }
      default:
        this.logger.error(`Unsupported LLM provider: ${providerName}`);
        throw new InternalServerErrorException(
          `Unsupported LLM provider: ${providerName}`,
        );
    }
  }

  /**
   * Get fallback chat model for quota errors
   * Returns null if no fallback is available
   */
  getFallbackChatModel(
    modelGroup: ModelGroup,
    overrideParams?: Partial<LlmModelConfig>,
  ): BaseChatModel | null {
    if (!this.fallbackProvider) {
      return null;
    }

    try {
      return this.getChatModel(
        modelGroup,
        this.fallbackProvider,
        overrideParams,
      );
    } catch (error) {
      this.logger.error(
        `Failed to get fallback chat model: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
      return null;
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

  /**
   * Where embeddings come from.
   *
   * Ollama is used when it has been given an embedding model, which lets the
   * project run semantic search with no cloud account. Otherwise this falls
   * back to Cohere Embed English v3 on Bedrock, the hosted default.
   *
   * The model must emit EMBEDDING_DIMENSIONS values, because the column it is
   * stored in is a fixed-width pgvector. mxbai-embed-large and bge-m3 both do;
   * nomic-embed-text emits 768 and is rejected below.
   */
  private getEmbeddingProvider(): EmbeddingProvider {
    const ollamaBaseURL = process.env.OLLAMA_BASE_URL;
    const ollamaModel = process.env.OLLAMA_EMBEDDING_MODEL;

    if (ollamaBaseURL && ollamaModel) {
      return {
        kind: 'ollama',
        baseURL: ollamaBaseURL.replace(/\/+$/, ''),
        apiKey: process.env.OLLAMA_API_KEY || 'ollama',
        model: ollamaModel,
      };
    }

    return { kind: 'bedrock', model: EMBEDDING_MODEL_ID };
  }

  /**
   * One embedding request for `texts`, returning the raw embeddings in the
   * order of `texts` for the caller to validate.
   */
  private async requestEmbeddings(
    provider: EmbeddingProvider,
    texts: string[],
    inputType: 'search_query' | 'search_document',
  ): Promise<unknown[]> {
    if (provider.kind === 'ollama') {
      // The OpenAI-compatible endpoint, so the same shape as any other
      // /v1/embeddings service; it takes a list of inputs. inputType has no
      // equivalent: Ollama embedding models are symmetric, encoding queries
      // and documents the same way.
      const response = await fetch(`${provider.baseURL}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({ model: provider.model, input: texts }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new OllamaEmbeddingHttpError(response.status, detail);
      }

      const body = (await response.json()) as {
        data?: { embedding?: unknown; index?: number }[];
      };

      if (!Array.isArray(body.data) || body.data.length === 0) {
        throw new Error('Invalid embedding format in Ollama response');
      }

      // Each item names the input it belongs to; keep the order of `texts`.
      return [...body.data]
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .map((item) => item.embedding);
    }

    const response = await this.bedrockClient.send(
      new InvokeModelCommand({
        modelId: provider.model,
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify({
          texts,
          input_type: inputType,
          truncate: 'END', // Truncate from end if text is too long
        }),
      }),
    );

    if (!response.body) {
      throw new Error('Empty response body from Bedrock');
    }

    const responseBody = JSON.parse(
      new TextDecoder().decode(response.body),
    ) as { embeddings?: unknown[] };

    if (
      !responseBody.embeddings ||
      !Array.isArray(responseBody.embeddings) ||
      responseBody.embeddings.length === 0
    ) {
      throw new Error('Invalid embedding format in response');
    }

    return responseBody.embeddings;
  }

  /**
   * Generate an embedding through the configured provider.
   *
   * @param text - Text to generate embedding for
   * @param inputType - 'search_query' for queries, 'search_document' for documents (default: 'search_document')
   * @returns EMBEDDING_DIMENSIONS-length float array
   * @throws Error if embedding generation fails after retries
   */
  async generateEmbedding(
    text: string,
    inputType: 'search_query' | 'search_document' = 'search_document',
  ): Promise<number[]> {
    const [embedding] = await this.generateEmbeddings([text], inputType);
    return embedding;
  }

  /**
   * Generate embeddings for several texts through the configured provider
   * ({@link getEmbeddingProvider}), {@link EMBEDDING_BATCH_SIZE} texts per
   * request, one request at a time. Each request is retried like a single
   * embedding. A text longer than {@link EMBEDDING_MAX_TEXT_LENGTH} is
   * embedded from its beginning.
   *
   * @param texts - Texts to embed; none may be empty or whitespace-only
   * @param inputType - 'search_query' for queries, 'search_document' for documents (default: 'search_document')
   * @returns One EMBEDDING_DIMENSIONS-length float array per text, in the order of `texts`
   * @throws Error if a text is empty or the provider rejects a request as
   *   invalid; {@link EmbeddingUnavailableError} if a request fails for any
   *   other reason
   */
  async generateEmbeddings(
    texts: string[],
    inputType: 'search_query' | 'search_document' = 'search_document',
  ): Promise<number[][]> {
    // Validate no text is empty or whitespace-only
    if (texts.some((text) => !text || text.trim().length === 0)) {
      this.logger.warn('Empty or whitespace-only text provided for embedding');
      throw new Error('Embedding generation failed: Text cannot be empty');
    }

    const provider = this.getEmbeddingProvider();
    const embeddings: number[][] = [];
    for (let start = 0; start < texts.length; start += EMBEDDING_BATCH_SIZE) {
      const batch = texts
        .slice(start, start + EMBEDDING_BATCH_SIZE)
        .map(capEmbeddingText);
      embeddings.push(...(await this.embedBatch(provider, batch, inputType)));
    }
    return embeddings;
  }

  /**
   * One request for at most {@link EMBEDDING_BATCH_SIZE} texts, with retries
   * and exponential backoff on throttling, unavailability, timeouts and
   * connection resets.
   */
  private async embedBatch(
    provider: EmbeddingProvider,
    texts: string[],
    inputType: 'search_query' | 'search_document',
  ): Promise<number[][]> {
    const modelId = provider.model;
    const maxRetries = 3;
    const baseDelay = 1000; // 1 second

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        this.logger.debug(
          `Generating ${texts.length} embedding(s) (attempt ${attempt + 1}/${maxRetries}, input_type: ${inputType})`,
        );

        const embeddings = await this.requestEmbeddings(
          provider,
          texts,
          inputType,
        );

        if (embeddings.length !== texts.length) {
          throw new Error(
            `Invalid embedding count: ${embeddings.length}, expected ${texts.length}`,
          );
        }

        const validEmbeddings = embeddings.map((embedding) => {
          if (!Array.isArray(embedding)) {
            throw new Error('Embedding is not an array');
          }

          // Validate all elements are numbers
          if (!embedding.every((item: unknown) => typeof item === 'number')) {
            throw new Error('Embedding array contains non-numeric values');
          }

          // The destination column is a fixed-width pgvector, so a model of
          // the wrong size cannot be stored at all. Name the model: the usual
          // cause is choosing a local embedding model with different
          // dimensions.
          if (embedding.length !== EMBEDDING_DIMENSIONS) {
            throw new Error(
              `Invalid embedding dimension: ${embedding.length}, expected ` +
                `${EMBEDDING_DIMENSIONS}. Model '${modelId}' is not compatible; ` +
                `choose an embedding model with ${EMBEDDING_DIMENSIONS} dimensions.`,
            );
          }

          return embedding;
        });

        this.logger.debug(
          `Successfully generated ${validEmbeddings.length} embedding(s)`,
        );

        // Track usage for monitoring (estimate tokens: ~1 token per 4 characters)
        const textLength = texts.reduce((sum, text) => sum + text.length, 0);
        this.logger.log({
          message: 'Embedding generation usage tracked',
          model: modelId,
          inputType,
          estimatedInputTokens: Math.ceil(textLength / 4),
          textLength,
          dimensions: EMBEDDING_DIMENSIONS,
          context: 'EmbeddingUsage',
        });

        return validEmbeddings;
      } catch (error) {
        const isLastAttempt = attempt === maxRetries - 1;
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';

        // Check for retryable errors
        const isRetryable =
          error instanceof OllamaEmbeddingHttpError
            ? error.retryable
            : error instanceof Error &&
              (error.name === 'ThrottlingException' ||
                error.name === 'ServiceUnavailableException' ||
                error.name === 'InternalServerException' ||
                errorMessage.includes('timeout') ||
                errorMessage.includes('ECONNRESET') ||
                errorMessage.includes('too_many_requests') ||
                // fetch to an unreachable Ollama host
                errorMessage.includes('fetch failed'));

        if (isRetryable && !isLastAttempt) {
          // Exponential backoff: 1s, 2s, 4s
          const delay = baseDelay * Math.pow(2, attempt);
          this.logger.warn(
            `Retryable error generating embedding: ${errorMessage}. Retrying in ${delay}ms...`,
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }

        // Log error with full context
        this.logger.error(
          `Failed to generate embedding after ${attempt + 1} attempts`,
          error instanceof Error ? error.stack : String(error),
        );

        const message = `Embedding generation failed: ${errorMessage}`;
        const rejectsTexts =
          error instanceof ValidationException ||
          (error instanceof OllamaEmbeddingHttpError && error.rejectsTexts);
        throw rejectsTexts
          ? new Error(message)
          : new EmbeddingUnavailableError(message);
      }
    }

    // Should never reach here due to throw in loop, but TypeScript needs this
    throw new EmbeddingUnavailableError(
      'Embedding generation failed: Maximum retries exceeded',
    );
  }
}
