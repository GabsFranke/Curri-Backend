import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { InternalServerErrorException } from '@nestjs/common';
import { LlmProxyService } from './llm-proxy.service';
import { LoggerService } from '../logger/logger.service';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';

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
    defaultProvider: 'openai',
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
        temperature: 0.7,
        streaming: true,
        modelName: 'gpt-3.5-turbo',
        openAIApiKey: 'test-openai-key',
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
        temperature: 0.7,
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
        temperature: 0.7,
        streaming: true,
        modelName: 'claude-3-haiku-20240307',
        anthropicApiKey: 'test-anthropic-key',
      });
      expect(model).toBe(mockAnthropicInstance);
    });

    it('should throw error for unsupported provider', () => {
      expect(() =>
        service.getChatModel('fast', 'unsupported' as 'openai'),
      ).toThrow(InternalServerErrorException);
    });

    it('should throw error when provider API key is missing', () => {
      const configWithoutKey = {
        ...mockLlmConfig,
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
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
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
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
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
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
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
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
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
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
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
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          stream: expect.anything(),
        }),
      );
    });
  });
});
