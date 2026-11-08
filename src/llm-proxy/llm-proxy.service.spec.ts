import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { InternalServerErrorException } from '@nestjs/common';
import {
  EmbeddingUnavailableError,
  LlmProxyService,
} from './llm-proxy.service';
import { ValidationException } from '@aws-sdk/client-bedrock-runtime';
import { LoggerService } from '../logger/logger.service';
import { NotificationService } from './notification.service';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import * as fc from 'fast-check';

// Mock the Langchain classes
jest.mock('@langchain/openai');
jest.mock('@langchain/google-genai');
jest.mock('@langchain/anthropic');

// Define a generic interface for our mock chat models
interface MockChatModel extends BaseChatModel {
  streamTokens: (
    input: string,
  ) => AsyncGenerator<Record<string, { content: string }>>;
}

describe('LlmProxyService', () => {
  let service: LlmProxyService;
  let configService: ConfigService;

  const mockLlmConfig = {
    availableProviders: ['openai', 'gemini', 'anthropic'],
    providers: {
      openai: {
        apiKey: 'test-openai-key',
        models: {
          fast: 'gpt-3.5-turbo',
          quality: 'gpt-4o',
        },
      },
      gemini: {
        apiKey: 'test-gemini-key',
        models: {
          fast: 'gemini-1.5-flash-latest',
          quality: 'gemini-1.5-pro-latest',
        },
      },
      anthropic: {
        apiKey: 'test-anthropic-key',
        models: {
          fast: 'claude-3-haiku-20240307',
          quality: 'claude-3-sonnet-20240229',
        },
      },
    },
    costs: {},
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LlmProxyService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue(mockLlmConfig),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            log: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
            debug: jest.fn(),
            verbose: jest.fn(),
            setContext: jest.fn(),
            setPath: jest.fn(),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            notifyQuotaError: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<LlmProxyService>(LlmProxyService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getChatModel', () => {
    it('should create OpenAI model with streaming enabled', () => {
      const mockOpenAIInstance: MockChatModel = {
        streamTokens: jest.fn(),
        // Add other methods of BaseChatModel if needed, with jest.fn()
      } as unknown as MockChatModel;
      (ChatOpenAI as jest.MockedClass<typeof ChatOpenAI>).mockImplementation(
        () => mockOpenAIInstance as unknown as ChatOpenAI,
      );

      const model = service.getChatModel('fast', 'openai', { streaming: true });

      expect(ChatOpenAI).toHaveBeenCalledWith({
        streaming: true,
        modelName: 'gpt-3.5-turbo',
        apiKey: 'test-openai-key',
      });
      expect(model).toBe(mockOpenAIInstance);
    });

    it('should create Gemini model with streaming enabled', () => {
      const mockGeminiInstance: MockChatModel = {
        streamTokens: jest.fn(),
      } as unknown as MockChatModel;
      (
        ChatGoogleGenerativeAI as jest.MockedClass<
          typeof ChatGoogleGenerativeAI
        >
      ).mockImplementation(
        () => mockGeminiInstance as unknown as ChatGoogleGenerativeAI,
      );

      const model = service.getChatModel('fast', 'gemini', { streaming: true });

      expect(ChatGoogleGenerativeAI).toHaveBeenCalledWith({
        streaming: true,
        model: 'gemini-1.5-flash-latest',
        apiKey: 'test-gemini-key',
      });
      expect(model).toBe(mockGeminiInstance);
    });

    it('should create Anthropic model with streaming enabled', () => {
      const mockAnthropicInstance: MockChatModel = {
        streamTokens: jest.fn(),
      } as unknown as MockChatModel;
      (
        ChatAnthropic as jest.MockedClass<typeof ChatAnthropic>
      ).mockImplementation(
        () => mockAnthropicInstance as unknown as ChatAnthropic,
      );

      const model = service.getChatModel('fast', 'anthropic', {
        streaming: true,
      });

      expect(ChatAnthropic).toHaveBeenCalledWith({
        streaming: true,
        modelName: 'claude-3-haiku-20240307',
        anthropicApiKey: 'test-anthropic-key',
      });
      expect(model).toBe(mockAnthropicInstance);
    });

    it('should throw error for unsupported provider', () => {
      expect(() => service.getChatModel('fast', 'unsupported')).toThrow(
        InternalServerErrorException,
      );
    });

    it('should throw error when provider API key is missing', () => {
      const configWithoutKey = {
        ...mockLlmConfig,
        availableProviders: ['gemini', 'anthropic'], // Remove openai from available
        providers: {
          ...mockLlmConfig.providers,
          openai: {
            ...mockLlmConfig.providers.openai,
            apiKey: undefined,
          },
        },
      };

      jest.spyOn(configService, 'get').mockReturnValue(configWithoutKey);

      expect(() => service.getChatModel('fast', 'openai')).toThrow(
        InternalServerErrorException,
      );
    });

    it('should throw error when model name is not configured', () => {
      const configWithoutModel = {
        ...mockLlmConfig,
        providers: {
          ...mockLlmConfig.providers,
          openai: {
            ...mockLlmConfig.providers.openai,
            models: {
              fast: undefined as unknown as string,
              quality: 'gpt-4o',
            },
          },
        },
      };

      jest.spyOn(configService, 'get').mockReturnValue(configWithoutModel);

      expect(() => service.getChatModel('fast', 'openai')).toThrow(
        InternalServerErrorException,
      );
    });

    describe('best model group', () => {
      const withBest = {
        ...mockLlmConfig,
        providers: {
          ...mockLlmConfig.providers,
          anthropic: {
            ...mockLlmConfig.providers.anthropic,
            models: {
              ...mockLlmConfig.providers.anthropic.models,
              best: 'claude-opus-5-5',
            },
          },
        },
      };

      it('uses the best model when the provider has one', () => {
        jest.spyOn(configService, 'get').mockReturnValue(withBest);

        service.getChatModel('best', 'anthropic');

        expect(ChatAnthropic).toHaveBeenCalledWith(
          expect.objectContaining({ modelName: 'claude-opus-5-5' }),
        );
      });

      it('falls back to the quality model when the provider has no best model', () => {
        const logger = (service as unknown as { logger: LoggerService }).logger;

        service.getChatModel('best', 'openai');

        expect(ChatOpenAI).toHaveBeenCalledWith(
          expect.objectContaining({ modelName: 'gpt-4o' }),
        );
        expect(logger.debug).toHaveBeenCalledWith(
          expect.stringContaining('no best model'),
        );
      });

      it('falls back to the quality model on the quota fallback provider', () => {
        (service as unknown as { fallbackProvider: string }).fallbackProvider =
          'openai';

        service.getFallbackChatModel('best');

        expect(ChatOpenAI).toHaveBeenCalledWith(
          expect.objectContaining({ modelName: 'gpt-4o' }),
        );
      });

      it('still throws when the quality model is missing too', () => {
        jest.spyOn(configService, 'get').mockReturnValue({
          ...mockLlmConfig,
          providers: {
            ...mockLlmConfig.providers,
            openai: {
              ...mockLlmConfig.providers.openai,
              models: { fast: 'gpt-3.5-turbo' },
            },
          },
        });

        expect(() => service.getChatModel('best', 'openai')).toThrow(
          InternalServerErrorException,
        );
      });
    });
  });

  describe('streaming functionality', () => {
    it('should call streamTokens and assert token callback is hit for OpenAI', async () => {
      const tokenCallback = jest.fn<void, [string]>();
      const mockStreamResponse = [
        { delta: { content: 'Hello' } },
        { delta: { content: ' world' } },
        { delta: { content: '!' } },
      ];

      const mockOpenAIInstance: MockChatModel = {
        streamTokens: jest.fn().mockImplementation(function* () {
          for (const chunk of mockStreamResponse) {
            if (chunk.delta.content) {
              tokenCallback(chunk.delta.content);
            }
            yield chunk;
          }
        }),
      } as unknown as MockChatModel;

      (ChatOpenAI as jest.MockedClass<typeof ChatOpenAI>).mockImplementation(
        () => mockOpenAIInstance as unknown as ChatOpenAI,
      );

      const llm = service.getChatModel('fast', 'openai', { streaming: true });

      const stream = (llm as unknown as MockChatModel).streamTokens('Hello');

      for await (const _ of stream) {
        // Consume stream
      }

      expect(tokenCallback).toHaveBeenCalledTimes(3);
      expect(tokenCallback).toHaveBeenNthCalledWith(1, 'Hello');
      expect(tokenCallback).toHaveBeenNthCalledWith(2, ' world');
      expect(tokenCallback).toHaveBeenNthCalledWith(3, '!');
    });

    it('should call streamTokens and assert token callback is hit for Gemini', async () => {
      const tokenCallback = jest.fn<void, [string]>();
      const mockStreamResponse = [
        { delta: { content: 'Hello' } },
        { delta: { content: ' from' } },
        { delta: { content: ' Gemini' } },
      ];

      const mockGeminiInstance: MockChatModel = {
        streamTokens: jest.fn().mockImplementation(function* () {
          for (const chunk of mockStreamResponse) {
            if (chunk.delta.content) {
              tokenCallback(chunk.delta.content);
            }
            yield chunk;
          }
        }),
      } as unknown as MockChatModel;

      (
        ChatGoogleGenerativeAI as jest.MockedClass<
          typeof ChatGoogleGenerativeAI
        >
      ).mockImplementation(
        () => mockGeminiInstance as unknown as ChatGoogleGenerativeAI,
      );

      const llm = service.getChatModel('fast', 'gemini', { streaming: true });

      const stream = (llm as unknown as MockChatModel).streamTokens('Hello');

      for await (const _ of stream) {
        // Consume stream
      }

      expect(tokenCallback).toHaveBeenCalledTimes(3);
      expect(tokenCallback).toHaveBeenNthCalledWith(1, 'Hello');
      expect(tokenCallback).toHaveBeenNthCalledWith(2, ' from');
      expect(tokenCallback).toHaveBeenNthCalledWith(3, ' Gemini');
    });

    it('should call streamTokens and assert token callback is hit for Anthropic', async () => {
      const tokenCallback = jest.fn<void, [string]>();
      const mockStreamResponse = [
        { delta: { content: 'Hello' } },
        { delta: { content: ' from' } },
        { delta: { content: ' Claude' } },
      ];

      const mockAnthropicInstance: MockChatModel = {
        streamTokens: jest.fn().mockImplementation(function* () {
          for (const chunk of mockStreamResponse) {
            if (chunk.delta.content) {
              tokenCallback(chunk.delta.content);
            }
            yield chunk;
          }
        }),
      } as unknown as MockChatModel;

      (
        ChatAnthropic as jest.MockedClass<typeof ChatAnthropic>
      ).mockImplementation(
        () => mockAnthropicInstance as unknown as ChatAnthropic,
      );

      const llm = service.getChatModel('fast', 'anthropic', {
        streaming: true,
      });

      const stream = (llm as unknown as MockChatModel).streamTokens('Hello');

      for await (const _ of stream) {
        // Consume stream
      }

      expect(tokenCallback).toHaveBeenCalledTimes(3);
      expect(tokenCallback).toHaveBeenNthCalledWith(1, 'Hello');
      expect(tokenCallback).toHaveBeenNthCalledWith(2, ' from');
      expect(tokenCallback).toHaveBeenNthCalledWith(3, ' Claude');
    });

    it('should ensure streaming:true is passed to all providers, not stream', () => {
      // Test OpenAI
      service.getChatModel('fast', 'openai', { streaming: true });
      expect(ChatOpenAI).toHaveBeenCalledWith(
        expect.objectContaining({
          streaming: true,
        }),
      );
      expect(ChatOpenAI).not.toHaveBeenCalledWith(
        expect.objectContaining({
          stream: expect.anything(),
        }),
      );

      // Test Gemini
      service.getChatModel('fast', 'gemini', { streaming: true });
      expect(ChatGoogleGenerativeAI).toHaveBeenCalledWith(
        expect.objectContaining({
          streaming: true,
        }),
      );
      expect(ChatGoogleGenerativeAI).not.toHaveBeenCalledWith(
        expect.objectContaining({
          stream: expect.anything(),
        }),
      );

      // Test Anthropic
      service.getChatModel('fast', 'anthropic', { streaming: true });
      expect(ChatAnthropic).toHaveBeenCalledWith(
        expect.objectContaining({
          streaming: true,
        }),
      );
      expect(ChatAnthropic).not.toHaveBeenCalledWith(
        expect.objectContaining({
          stream: expect.anything(),
        }),
      );
    });
  });

  describe('generateEmbedding', () => {
    let mockBedrockClient: {
      send: jest.Mock;
    };

    beforeEach(() => {
      // Mock the BedrockRuntimeClient
      mockBedrockClient = {
        send: jest.fn(),
      };
      // Replace the bedrockClient instance
      (service as any).bedrockClient = mockBedrockClient;
    });

    it('should generate 1024-dimensional embedding successfully', async () => {
      const mockEmbedding = new Array(1024).fill(0).map(() => Math.random());
      mockBedrockClient.send.mockResolvedValue({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: [mockEmbedding] }),
        ),
      });

      const result = await service.generateEmbedding('test text');

      expect(result).toEqual(mockEmbedding);
      expect(result.length).toBe(1024);
      expect(mockBedrockClient.send).toHaveBeenCalledTimes(1);
    });

    it('should throw error for empty or whitespace-only text', async () => {
      await expect(service.generateEmbedding('')).rejects.toThrow(
        'Text cannot be empty',
      );
      await expect(service.generateEmbedding('   ')).rejects.toThrow(
        'Text cannot be empty',
      );
      await expect(service.generateEmbedding('\n\t  ')).rejects.toThrow(
        'Text cannot be empty',
      );
    });

    it('should throw error for invalid embedding dimensions', async () => {
      const mockEmbedding = new Array(768).fill(0.1); // Wrong dimension
      mockBedrockClient.send.mockResolvedValue({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: [mockEmbedding] }),
        ),
      });

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        'Invalid embedding dimension: 768, expected 1024',
      );
    });

    it('should throw error for empty response body', async () => {
      mockBedrockClient.send.mockResolvedValue({
        body: undefined,
      });

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        'Empty response body from Bedrock',
      );
    });

    it('should throw error for invalid embedding format', async () => {
      mockBedrockClient.send.mockResolvedValue({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: ['invalid'] }),
        ),
      });

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        'Embedding is not an array',
      );
    });

    it('should retry on throttling exception', async () => {
      const mockEmbedding = new Array(1024).fill(0).map(() => Math.random());
      const throttlingError = new Error('ThrottlingException');
      throttlingError.name = 'ThrottlingException';

      mockBedrockClient.send
        .mockRejectedValueOnce(throttlingError)
        .mockResolvedValueOnce({
          body: new TextEncoder().encode(
            JSON.stringify({ embeddings: [mockEmbedding] }),
          ),
        });

      const result = await service.generateEmbedding('test text');

      expect(result).toEqual(mockEmbedding);
      expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
    });

    it('should retry on service unavailable exception', async () => {
      const mockEmbedding = new Array(1024).fill(0).map(() => Math.random());
      const serviceError = new Error('ServiceUnavailableException');
      serviceError.name = 'ServiceUnavailableException';

      mockBedrockClient.send
        .mockRejectedValueOnce(serviceError)
        .mockResolvedValueOnce({
          body: new TextEncoder().encode(
            JSON.stringify({ embeddings: [mockEmbedding] }),
          ),
        });

      const result = await service.generateEmbedding('test text');

      expect(result).toEqual(mockEmbedding);
      expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
    });

    it('should fail after max retries on persistent errors', async () => {
      const throttlingError = new Error('ThrottlingException');
      throttlingError.name = 'ThrottlingException';

      mockBedrockClient.send.mockRejectedValue(throttlingError);

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        'Embedding generation failed: ThrottlingException',
      );

      expect(mockBedrockClient.send).toHaveBeenCalledTimes(3); // maxRetries = 3
    });

    it('should not retry on non-retryable errors', async () => {
      const validationError = new Error('ValidationException');
      validationError.name = 'ValidationException';

      mockBedrockClient.send.mockRejectedValue(validationError);

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        'Embedding generation failed: ValidationException',
      );

      expect(mockBedrockClient.send).toHaveBeenCalledTimes(1); // No retries
    });

    it('should handle timeout errors with retry', async () => {
      const mockEmbedding = new Array(1024).fill(0).map(() => Math.random());
      const timeoutError = new Error('Request timeout');

      mockBedrockClient.send
        .mockRejectedValueOnce(timeoutError)
        .mockResolvedValueOnce({
          body: new TextEncoder().encode(
            JSON.stringify({ embeddings: [mockEmbedding] }),
          ),
        });

      const result = await service.generateEmbedding('test text');

      expect(result).toEqual(mockEmbedding);
      expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
    });

    it('should track usage with estimated token count', async () => {
      const mockEmbedding = new Array(1024).fill(0).map(() => Math.random());
      const testText = 'This is a test text for embedding generation';
      const expectedTokens = Math.ceil(testText.length / 4);

      mockBedrockClient.send.mockResolvedValue({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: [mockEmbedding] }),
        ),
      });

      const loggerService = (service as any).logger;
      const logSpy = jest.spyOn(loggerService, 'log');

      await service.generateEmbedding(testText);

      // Verify usage tracking was logged
      expect(logSpy).toHaveBeenCalledWith({
        message: 'Embedding generation usage tracked',
        model: 'cohere.embed-english-v3',
        inputType: 'search_document',
        estimatedInputTokens: expectedTokens,
        textLength: testText.length,
        dimensions: 1024,
        context: 'EmbeddingUsage',
      });
    });

    it('should estimate tokens correctly for various text lengths', async () => {
      const mockEmbedding = new Array(1024).fill(0).map(() => Math.random());
      mockBedrockClient.send.mockResolvedValue({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: [mockEmbedding] }),
        ),
      });

      const loggerService = (service as any).logger;
      const logSpy = jest.spyOn(loggerService, 'log');

      // Test with different text lengths (excluding empty strings)
      const testCases = [
        { text: 'a', expectedTokens: 1 },
        { text: 'abcd', expectedTokens: 1 },
        { text: 'abcde', expectedTokens: 2 },
        { text: 'a'.repeat(100), expectedTokens: 25 },
        { text: 'a'.repeat(1000), expectedTokens: 250 },
      ];

      for (const testCase of testCases) {
        logSpy.mockClear();
        await service.generateEmbedding(testCase.text);

        expect(logSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            estimatedInputTokens: testCase.expectedTokens,
            textLength: testCase.text.length,
          }),
        );
      }
    });

    describe('Error Handling', () => {
      describe('API Error Scenarios', () => {
        it('should throw descriptive error for AccessDeniedException', async () => {
          const accessDeniedError = new Error('Access denied to model');
          accessDeniedError.name = 'AccessDeniedException';

          mockBedrockClient.send.mockRejectedValue(accessDeniedError);

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding generation failed: Access denied to model',
          );
          expect(mockBedrockClient.send).toHaveBeenCalledTimes(1); // No retries for access errors
        });

        it('should throw descriptive error for ResourceNotFoundException', async () => {
          const notFoundError = new Error('Model not found');
          notFoundError.name = 'ResourceNotFoundException';

          mockBedrockClient.send.mockRejectedValue(notFoundError);

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding generation failed: Model not found',
          );
          expect(mockBedrockClient.send).toHaveBeenCalledTimes(1); // No retries
        });

        it('should throw descriptive error for ModelNotReadyException', async () => {
          const modelNotReadyError = new Error('Model is not ready');
          modelNotReadyError.name = 'ModelNotReadyException';

          mockBedrockClient.send.mockRejectedValue(modelNotReadyError);

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding generation failed: Model is not ready',
          );
          expect(mockBedrockClient.send).toHaveBeenCalledTimes(1); // No retries
        });

        it('should retry on InternalServerException', async () => {
          const mockEmbedding = new Array(1024)
            .fill(0)
            .map(() => Math.random());
          const internalError = new Error('Internal server error');
          internalError.name = 'InternalServerException';

          mockBedrockClient.send
            .mockRejectedValueOnce(internalError)
            .mockResolvedValueOnce({
              body: new TextEncoder().encode(
                JSON.stringify({ embeddings: [mockEmbedding] }),
              ),
            });

          const result = await service.generateEmbedding('test text');

          expect(result).toEqual(mockEmbedding);
          expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
        });

        it('should retry on ECONNRESET network error', async () => {
          const mockEmbedding = new Array(1024)
            .fill(0)
            .map(() => Math.random());
          const networkError = new Error('socket hang up - ECONNRESET');

          mockBedrockClient.send
            .mockRejectedValueOnce(networkError)
            .mockResolvedValueOnce({
              body: new TextEncoder().encode(
                JSON.stringify({ embeddings: [mockEmbedding] }),
              ),
            });

          const result = await service.generateEmbedding('test text');

          expect(result).toEqual(mockEmbedding);
          expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
        });

        it('should throw descriptive error for malformed JSON response', async () => {
          mockBedrockClient.send.mockResolvedValue({
            body: new TextEncoder().encode('invalid json'),
          });

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            /Embedding generation failed/,
          );
        });

        it('should throw descriptive error for missing embedding field', async () => {
          mockBedrockClient.send.mockResolvedValue({
            body: new TextEncoder().encode(
              JSON.stringify({ data: 'no embedding' }),
            ),
          });

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Invalid embedding format in response',
          );
        });

        it('should throw descriptive error for non-array embedding', async () => {
          mockBedrockClient.send.mockResolvedValue({
            body: new TextEncoder().encode(
              JSON.stringify({ embeddings: ['not an array'] }),
            ),
          });

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding is not an array',
          );
        });
      });

      describe('Retry Behavior', () => {
        it('should retry exactly 3 times before failing', async () => {
          const throttlingError = new Error('ThrottlingException');
          throttlingError.name = 'ThrottlingException';

          mockBedrockClient.send.mockRejectedValue(throttlingError);

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding generation failed: ThrottlingException',
          );

          expect(mockBedrockClient.send).toHaveBeenCalledTimes(3);
        });

        it('should implement exponential backoff (1s, 2s, 4s)', async () => {
          jest.useFakeTimers();

          try {
            const mockEmbedding = new Array(1024)
              .fill(0)
              .map(() => Math.random());
            const throttlingError = new Error('ThrottlingException');
            throttlingError.name = 'ThrottlingException';

            mockBedrockClient.send
              .mockRejectedValueOnce(throttlingError)
              .mockRejectedValueOnce(throttlingError)
              .mockResolvedValueOnce({
                body: new TextEncoder().encode(
                  JSON.stringify({ embeddings: [mockEmbedding] }),
                ),
              });

            const promise = service.generateEmbedding('test text');

            // First attempt fails immediately
            await jest.advanceTimersByTimeAsync(0);

            // Wait for first retry delay (1000ms)
            await jest.advanceTimersByTimeAsync(1000);

            // Wait for second retry delay (2000ms)
            await jest.advanceTimersByTimeAsync(2000);

            const result = await promise;

            expect(result).toEqual(mockEmbedding);
            expect(mockBedrockClient.send).toHaveBeenCalledTimes(3);
          } finally {
            jest.useRealTimers();
          }
        });

        it('should not retry non-retryable errors', async () => {
          const validationError = new Error('Invalid input');
          validationError.name = 'ValidationException';

          mockBedrockClient.send.mockRejectedValue(validationError);

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding generation failed: Invalid input',
          );

          expect(mockBedrockClient.send).toHaveBeenCalledTimes(1);
        });

        it('should retry all retryable error types', async () => {
          jest.useFakeTimers();

          try {
            const mockEmbedding = new Array(1024)
              .fill(0)
              .map(() => Math.random());

            const retryableErrors = [
              { name: 'ThrottlingException', message: 'Rate limit exceeded' },
              {
                name: 'ServiceUnavailableException',
                message: 'Service unavailable',
              },
              { name: 'InternalServerException', message: 'Internal error' },
              { message: 'Request timeout' }, // timeout error
              { message: 'Connection reset - ECONNRESET' }, // network error
            ];

            for (const errorConfig of retryableErrors) {
              mockBedrockClient.send.mockClear();

              const error = new Error(errorConfig.message);
              if (errorConfig.name) {
                error.name = errorConfig.name;
              }

              mockBedrockClient.send
                .mockRejectedValueOnce(error)
                .mockResolvedValueOnce({
                  body: new TextEncoder().encode(
                    JSON.stringify({ embeddings: [mockEmbedding] }),
                  ),
                });

              const promise = service.generateEmbedding('test text');
              await jest.advanceTimersByTimeAsync(1000);
              const result = await promise;

              expect(result).toEqual(mockEmbedding);
              expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
            }
          } finally {
            jest.useRealTimers();
          }
        });

        it('should succeed on first retry after transient error', async () => {
          jest.useFakeTimers();

          try {
            const mockEmbedding = new Array(1024)
              .fill(0)
              .map(() => Math.random());
            const serviceError = new Error('ServiceUnavailableException');
            serviceError.name = 'ServiceUnavailableException';

            mockBedrockClient.send
              .mockRejectedValueOnce(serviceError)
              .mockResolvedValueOnce({
                body: new TextEncoder().encode(
                  JSON.stringify({ embeddings: [mockEmbedding] }),
                ),
              });

            const promise = service.generateEmbedding('test text');
            await jest.advanceTimersByTimeAsync(1000);
            const result = await promise;

            expect(result).toEqual(mockEmbedding);
            expect(mockBedrockClient.send).toHaveBeenCalledTimes(2);
          } finally {
            jest.useRealTimers();
          }
        });

        it('should succeed on second retry after multiple transient errors', async () => {
          jest.useFakeTimers();

          try {
            const mockEmbedding = new Array(1024)
              .fill(0)
              .map(() => Math.random());
            const throttlingError = new Error('ThrottlingException');
            throttlingError.name = 'ThrottlingException';

            mockBedrockClient.send
              .mockRejectedValueOnce(throttlingError)
              .mockRejectedValueOnce(throttlingError)
              .mockResolvedValueOnce({
                body: new TextEncoder().encode(
                  JSON.stringify({ embeddings: [mockEmbedding] }),
                ),
              });

            const promise = service.generateEmbedding('test text');
            await jest.advanceTimersByTimeAsync(1000); // First retry
            await jest.advanceTimersByTimeAsync(2000); // Second retry
            const result = await promise;

            expect(result).toEqual(mockEmbedding);
            expect(mockBedrockClient.send).toHaveBeenCalledTimes(3);
          } finally {
            jest.useRealTimers();
          }
        });
      });

      describe('Descriptive Error Messages', () => {
        it('should include original error message in thrown error', async () => {
          const customError = new Error('Custom error message from AWS');
          customError.name = 'CustomException';

          mockBedrockClient.send.mockRejectedValue(customError);

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding generation failed: Custom error message from AWS',
          );
        });

        it('should provide clear error for dimension mismatch', async () => {
          const wrongDimensionEmbedding = new Array(512).fill(0.1);
          mockBedrockClient.send.mockResolvedValue({
            body: new TextEncoder().encode(
              JSON.stringify({ embeddings: [wrongDimensionEmbedding] }),
            ),
          });

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Invalid embedding dimension: 512, expected 1024',
          );
        });

        it('should provide clear error for empty response', async () => {
          mockBedrockClient.send.mockResolvedValue({
            body: undefined,
          });

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Empty response body from Bedrock',
          );
        });

        it('should provide clear error for invalid format', async () => {
          mockBedrockClient.send.mockResolvedValue({
            body: new TextEncoder().encode(
              JSON.stringify({ embeddings: [null] }),
            ),
          });

          await expect(service.generateEmbedding('test text')).rejects.toThrow(
            'Embedding is not an array',
          );
        });

        it('should log errors with full context', async () => {
          const loggerService = (service as any).logger;
          const errorSpy = jest.spyOn(loggerService, 'error');

          const testError = new Error('Test error');
          testError.name = 'TestException';
          mockBedrockClient.send.mockRejectedValue(testError);

          await expect(
            service.generateEmbedding('test text'),
          ).rejects.toThrow();

          expect(errorSpy).toHaveBeenCalledWith(
            'Failed to generate embedding after 1 attempts',
            expect.any(String), // Stack trace
          );
        });

        it('should log retry warnings with delay information', async () => {
          jest.useFakeTimers();

          const loggerService = (service as any).logger;
          const warnSpy = jest.spyOn(loggerService, 'warn');

          const mockEmbedding = new Array(1024)
            .fill(0)
            .map(() => Math.random());
          const throttlingError = new Error('ThrottlingException');
          throttlingError.name = 'ThrottlingException';

          mockBedrockClient.send
            .mockRejectedValueOnce(throttlingError)
            .mockResolvedValueOnce({
              body: new TextEncoder().encode(
                JSON.stringify({ embeddings: [mockEmbedding] }),
              ),
            });

          const promise = service.generateEmbedding('test text');
          await jest.advanceTimersByTimeAsync(1000);
          await promise;

          expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining('Retryable error generating embedding'),
          );
          expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining('Retrying in 1000ms'),
          );

          jest.useRealTimers();
        });
      });
    });

    /**
     * Property 3: Embedding Dimension Consistency
     *
     * **Validates: Requirements 2.7, 4.3**
     *
     * For any text input to LlmProxyService.generateEmbedding(),
     * the returned vector should always be exactly 1024 dimensions.
     *
     * This property test generates random text inputs of varying lengths
     * and verifies that the embedding dimension is always consistent.
     */
    describe('Property Test: Embedding Dimension Consistency', () => {
      it('should always return exactly 1024 dimensions for any non-empty text input', async () => {
        await fc.assert(
          fc.asyncProperty(
            // Generate random text inputs of varying lengths (1 to 10000 characters, excluding whitespace-only)
            fc
              .string({ minLength: 1, maxLength: 10000 })
              .filter((s) => s.trim().length > 0),
            async (text) => {
              // Mock Bedrock to return a valid 1024-dimensional embedding
              const mockEmbedding = new Array(1024)
                .fill(0)
                .map(() => Math.random());
              mockBedrockClient.send.mockResolvedValueOnce({
                body: new TextEncoder().encode(
                  JSON.stringify({ embeddings: [mockEmbedding] }),
                ),
              });

              // Call generateEmbedding with the random text
              const result = await service.generateEmbedding(text);

              // Verify the result is always exactly 1024 dimensions
              expect(result).toHaveLength(1024);
              expect(Array.isArray(result)).toBe(true);
              expect(result.every((val) => typeof val === 'number')).toBe(true);
            },
          ),
          {
            numRuns: 100, // Minimum 100 iterations as per requirements
            verbose: false,
          },
        );
      });

      it('should handle various text patterns consistently', async () => {
        await fc.assert(
          fc.asyncProperty(
            // Generate different types of text patterns (excluding empty/whitespace-only strings)
            fc.oneof(
              fc.string({ minLength: 1 }).filter((s) => s.trim().length > 0), // Random strings
              fc.lorem().filter((s) => s.trim().length > 0), // Lorem ipsum text
              fc
                .string({ minLength: 1, maxLength: 1 })
                .filter((s) => s.trim().length > 0), // Single character
              fc
                .string({ minLength: 5000, maxLength: 10000 })
                .filter((s) => s.trim().length > 0), // Very long text
            ),
            async (text) => {
              // Mock Bedrock to return a valid 1024-dimensional embedding
              const mockEmbedding = new Array(1024)
                .fill(0)
                .map(() => Math.random());
              mockBedrockClient.send.mockResolvedValueOnce({
                body: new TextEncoder().encode(
                  JSON.stringify({ embeddings: [mockEmbedding] }),
                ),
              });

              // Call generateEmbedding
              const result = await service.generateEmbedding(text);

              // Verify dimension consistency
              expect(result).toHaveLength(1024);
              expect(
                result.every((val) => typeof val === 'number' && !isNaN(val)),
              ).toBe(true);
            },
          ),
          {
            numRuns: 100, // Minimum 100 iterations
            verbose: false,
          },
        );
      });
    });
  });

  describe('generateEmbeddings', () => {
    let send: jest.Mock;

    /** The texts one Bedrock request carried. */
    const sentTexts = (call: unknown[]): string[] =>
      (
        JSON.parse(
          String((call[0] as { input: { body: string } }).input.body),
        ) as { texts: string[] }
      ).texts;

    /** A response with one vector per text, every entry the text's number. */
    const respondWithTextNumbers = (command: {
      input: { body: string };
    }): Promise<{ body: Uint8Array }> => {
      const { texts } = JSON.parse(command.input.body) as { texts: string[] };
      const embeddings = texts.map((text) =>
        new Array(1024).fill(Number(text.replace('text ', ''))),
      );
      return Promise.resolve({
        body: new TextEncoder().encode(JSON.stringify({ embeddings })),
      });
    };

    beforeEach(() => {
      send = jest.fn(respondWithTextNumbers);
      (service as any).bedrockClient = { send };
    });

    it('splits 200 texts into requests of 96, 96 and 8 and keeps their order', async () => {
      const texts = Array.from({ length: 200 }, (_v, i) => `text ${i}`);

      const result = await service.generateEmbeddings(texts, 'search_document');

      expect(send.mock.calls.map((call) => sentTexts(call))).toEqual([
        texts.slice(0, 96),
        texts.slice(96, 192),
        texts.slice(192),
      ]);
      expect(result).toHaveLength(200);
      expect(result.map((vector) => vector[0])).toEqual(
        texts.map((_text, i) => i),
      );
      expect(result.every((vector) => vector.length === 1024)).toBe(true);
    });

    it('sends the input type with every request', async () => {
      const texts = Array.from({ length: 100 }, (_v, i) => `text ${i}`);

      await service.generateEmbeddings(texts, 'search_query');

      expect(send).toHaveBeenCalledTimes(2);
      for (const call of send.mock.calls) {
        const body = JSON.parse(
          String((call[0] as { input: { body: string } }).input.body),
        ) as { input_type: string };
        expect(body.input_type).toBe('search_query');
      }
    });

    it('returns nothing and sends nothing for no texts', async () => {
      await expect(service.generateEmbeddings([])).resolves.toEqual([]);
      expect(send).not.toHaveBeenCalled();
    });

    it('rejects an empty or whitespace-only text before any request', async () => {
      await expect(
        service.generateEmbeddings(['text 1', '  ', 'text 2']),
      ).rejects.toThrow('Text cannot be empty');
      expect(send).not.toHaveBeenCalled();
    });

    it('rejects a response with fewer vectors than texts, without retrying', async () => {
      send.mockResolvedValueOnce({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: [new Array(1024).fill(0.1)] }),
        ),
      });

      await expect(
        service.generateEmbeddings(['text 1', 'text 2']),
      ).rejects.toThrow('Invalid embedding count: 1, expected 2');
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('rejects a response with one vector of the wrong dimension', async () => {
      send.mockResolvedValueOnce({
        body: new TextEncoder().encode(
          JSON.stringify({
            embeddings: [new Array(1024).fill(0.1), new Array(512).fill(0.1)],
          }),
        ),
      });

      await expect(
        service.generateEmbeddings(['text 1', 'text 2']),
      ).rejects.toThrow('Invalid embedding dimension: 512, expected 1024');
    });

    it('cuts a text to the 2048 characters Bedrock accepts', async () => {
      const long = `text 7 ${'a'.repeat(3000)}`;
      // An emoji (two UTF-16 code units) across the cut is dropped whole.
      const emojiAtCut = `${'b'.repeat(2047)}\u{1F600}c`;
      send.mockResolvedValueOnce({
        body: new TextEncoder().encode(
          JSON.stringify({
            embeddings: [1, 2, 3].map((n) => new Array(1024).fill(n)),
          }),
        ),
      });

      const result = await service.generateEmbeddings([
        'text 1',
        long,
        emojiAtCut,
      ]);

      expect(result.map((vector) => vector[0])).toEqual([1, 2, 3]);

      expect(sentTexts(send.mock.calls[0])).toEqual([
        'text 1',
        long.slice(0, 2048),
        'b'.repeat(2047),
      ]);
    });

    describe('failure types', () => {
      it('fails with EmbeddingUnavailableError when throttling outlasts the retries', async () => {
        jest.useFakeTimers();
        try {
          const throttlingError = new Error('Rate exceeded');
          throttlingError.name = 'ThrottlingException';
          send.mockRejectedValue(throttlingError);

          const promise = service.generateEmbeddings(['text 1']);
          const assertion = expect(promise).rejects.toBeInstanceOf(
            EmbeddingUnavailableError,
          );
          await jest.advanceTimersByTimeAsync(3000);
          await assertion;
          expect(send).toHaveBeenCalledTimes(3);
        } finally {
          jest.useRealTimers();
        }
      });

      it('fails with EmbeddingUnavailableError when there are no credentials', async () => {
        const credentialsError = new Error(
          'Could not load credentials from any providers',
        );
        credentialsError.name = 'CredentialsProviderError';
        send.mockRejectedValue(credentialsError);

        const failure = service.generateEmbeddings(['text 1']);

        await expect(failure).rejects.toBeInstanceOf(EmbeddingUnavailableError);
        await expect(failure).rejects.toThrow(
          'Embedding generation failed: Could not load credentials from any providers',
        );
        expect(send).toHaveBeenCalledTimes(1);
      });

      it('fails with EmbeddingUnavailableError on a malformed response', async () => {
        send.mockResolvedValueOnce({
          body: new TextEncoder().encode(JSON.stringify({ embeddings: [] })),
        });

        await expect(
          service.generateEmbeddings(['text 1']),
        ).rejects.toBeInstanceOf(EmbeddingUnavailableError);
      });

      it('fails with a plain Error when Bedrock rejects the request as invalid', async () => {
        send.mockRejectedValue(
          new ValidationException({
            message: 'Malformed input request',
            $metadata: {},
          }),
        );

        const failure = service.generateEmbeddings(['text 1']);

        await expect(failure).rejects.toThrow(
          'Embedding generation failed: Malformed input request',
        );
        await expect(failure).rejects.not.toBeInstanceOf(
          EmbeddingUnavailableError,
        );
        expect(send).toHaveBeenCalledTimes(1);
      });

      it('fails with a plain Error for an empty text', async () => {
        await expect(
          service.generateEmbeddings(['']),
        ).rejects.not.toBeInstanceOf(EmbeddingUnavailableError);
      });
    });

    it('retries a throttled request and keeps the order', async () => {
      jest.useFakeTimers();
      try {
        const throttlingError = new Error('Rate exceeded');
        throttlingError.name = 'ThrottlingException';
        // The second request (texts 96 to 99) is throttled once.
        send
          .mockImplementationOnce(respondWithTextNumbers)
          .mockRejectedValueOnce(throttlingError);
        const texts = Array.from({ length: 100 }, (_v, i) => `text ${i}`);

        const promise = service.generateEmbeddings(texts);
        await jest.advanceTimersByTimeAsync(1000);
        const result = await promise;

        expect(send).toHaveBeenCalledTimes(3);
        expect(sentTexts(send.mock.calls[1])).toEqual(texts.slice(96));
        expect(sentTexts(send.mock.calls[2])).toEqual(texts.slice(96));
        expect(result.map((vector) => vector[0])).toEqual(
          texts.map((_text, i) => i),
        );
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('generateEmbedding via Ollama', () => {
    const originalBaseUrl = process.env.OLLAMA_BASE_URL;
    const originalModel = process.env.OLLAMA_EMBEDDING_MODEL;
    let fetchMock: jest.Mock;

    const setEnv = (key: string, value: string | undefined) => {
      const env = process.env as Record<string, string | undefined>;
      if (value === undefined) delete env[key];
      else env[key] = value;
    };

    beforeEach(() => {
      // Trailing slash included on purpose: the base URL is user supplied and
      // must not produce a double slash in the request path.
      setEnv('OLLAMA_BASE_URL', 'http://localhost:11434/v1/');
      setEnv('OLLAMA_EMBEDDING_MODEL', 'mxbai-embed-large');
      fetchMock = jest.fn();
      global.fetch = fetchMock;
    });

    afterEach(() => {
      setEnv('OLLAMA_BASE_URL', originalBaseUrl);
      setEnv('OLLAMA_EMBEDDING_MODEL', originalModel);
    });

    it('calls the OpenAI-compatible endpoint and returns the vector', async () => {
      const embedding = new Array(1024).fill(0).map(() => Math.random());
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ data: [{ embedding }] }),
      });

      const result = await service.generateEmbedding('test text');

      expect(result).toEqual(embedding);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('http://localhost:11434/v1/embeddings');
      expect(JSON.parse(init.body as string)).toEqual({
        model: 'mxbai-embed-large',
        input: ['test text'],
      });
    });

    it('rejects a model whose dimensions do not fit the column, naming it', async () => {
      // nomic-embed-text emits 768, a common wrong choice.
      setEnv('OLLAMA_EMBEDDING_MODEL', 'nomic-embed-text');
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ data: [{ embedding: new Array(768).fill(0.1) }] }),
      });

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        /nomic-embed-text.*not compatible/s,
      );
    });

    it('surfaces an HTTP failure from Ollama', async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('model not found'),
      });

      await expect(service.generateEmbedding('test text')).rejects.toThrow(
        /Ollama embeddings request failed \(404\)/,
      );
    });

    it('sends a batch as one request and keeps the order the response gives by index', async () => {
      fetchMock.mockImplementation((_url: string, init: RequestInit) => {
        const { input } = JSON.parse(init.body as string) as {
          input: string[];
        };
        // Answer in reverse order: the index says which input each one is.
        const data = input
          .map((text, index) => ({
            index,
            embedding: new Array(1024).fill(Number(text.replace('text ', ''))),
          }))
          .reverse();
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ data }),
        });
      });
      const texts = Array.from({ length: 100 }, (_v, i) => `text ${i}`);

      const result = await service.generateEmbeddings(texts);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.map((vector) => vector[0])).toEqual(
        texts.map((_text, i) => i),
      );
    });

    it('fails with a plain Error when Ollama rejects the request as invalid', async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 400,
        text: () => Promise.resolve('input too long'),
      });

      const failure = service.generateEmbedding('test text');

      await expect(failure).rejects.toThrow(
        /Ollama embeddings request failed \(400\)/,
      );
      await expect(failure).rejects.not.toBeInstanceOf(
        EmbeddingUnavailableError,
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('retries a 503 from Ollama, then fails with EmbeddingUnavailableError', async () => {
      jest.useFakeTimers();
      try {
        fetchMock.mockResolvedValue({
          ok: false,
          status: 503,
          text: () => Promise.resolve('loading model'),
        });

        const promise = service.generateEmbedding('test text');
        const assertion = expect(promise).rejects.toBeInstanceOf(
          EmbeddingUnavailableError,
        );
        await jest.advanceTimersByTimeAsync(3000);
        await assertion;
        expect(fetchMock).toHaveBeenCalledTimes(3);
      } finally {
        jest.useRealTimers();
      }
    });

    it('falls back to Bedrock when no embedding model is named', async () => {
      setEnv('OLLAMA_EMBEDDING_MODEL', undefined);
      const embedding = new Array(1024).fill(0.2);
      const send = jest.fn().mockResolvedValue({
        body: new TextEncoder().encode(
          JSON.stringify({ embeddings: [embedding] }),
        ),
      });
      (service as unknown as { bedrockClient: unknown }).bedrockClient = {
        send,
      };

      const result = await service.generateEmbedding('test text');

      expect(result).toEqual(embedding);
      expect(send).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('with no provider configured', () => {
    beforeEach(() => {
      jest.spyOn(configService, 'get').mockReturnValue({
        availableProviders: [],
        providers: {},
        costs: {},
      });
    });

    it('fails with a message naming what to set, rather than an undefined provider', () => {
      expect(() => service.getChatModel('fast')).toThrow(
        /No LLM provider is configured/,
      );
      expect(() => service.getChatModel('fast')).toThrow(/OLLAMA_BASE_URL/);
    });
  });

  describe('resolvePreferredProvider', () => {
    it('returns the preferred provider when it is configured', () => {
      expect(service.resolvePreferredProvider('gemini')).toBe('gemini');
    });

    it('substitutes an available provider when the preferred one is not configured', () => {
      // A deployment serving only local models has no Gemini to fall back on,
      // but the internal task that prefers it should still run.
      jest.spyOn(configService, 'get').mockReturnValue({
        availableProviders: ['ollama'],
        providers: {
          ollama: {
            baseURL: 'http://localhost:11434/v1',
            apiKey: 'ollama',
            models: { fast: 'gpt-oss:20b', quality: 'gpt-oss:120b' },
          },
        },
        costs: {},
      });

      expect(service.resolvePreferredProvider('gemini')).toBe('ollama');
    });

    it('returns undefined when no provider is configured at all', () => {
      jest.spyOn(configService, 'get').mockReturnValue({
        availableProviders: [],
        providers: {},
        costs: {},
      });

      expect(service.resolvePreferredProvider('gemini')).toBeUndefined();
    });
  });
});
