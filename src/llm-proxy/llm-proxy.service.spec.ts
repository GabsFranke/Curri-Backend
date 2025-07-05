import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { InternalServerErrorException } from '@nestjs/common';
import { LlmProxyService } from './llm-proxy.service';
import { ChatOpenAI } from '@langchain/openai';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatAnthropic } from '@langchain/anthropic';

// Mock the Langchain classes
jest.mock('@langchain/openai');
jest.mock('@langchain/google-genai');
jest.mock('@langchain/anthropic');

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
          fast: 'gemini-2.5-flash-lite-preview-06-17',
          quality: 'gemini-2.5-pro',
        },
      },
      anthropic: {
        apiKey: 'test-anthropic-key',
        models: {
          fast: 'claude-3-haiku-20240307',
          quality: 'claude-3-5-sonnet-20241022',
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
      const mockOpenAIInstance = {
        streamTokens: jest.fn(),
      };
      (ChatOpenAI as jest.MockedClass<typeof ChatOpenAI>).mockImplementation(
        () => mockOpenAIInstance as any,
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
      const mockGeminiInstance = {
        streamTokens: jest.fn(),
      };
      (
        ChatGoogleGenerativeAI as jest.MockedClass<
          typeof ChatGoogleGenerativeAI
        >
      ).mockImplementation(() => mockGeminiInstance as any);

      const model = service.getChatModel('fast', 'gemini', { streaming: true });

      expect(ChatGoogleGenerativeAI).toHaveBeenCalledWith({
        temperature: 0.7,
        streaming: true,
        model: 'gemini-2.5-flash-lite-preview-06-17',
        apiKey: 'test-gemini-key',
      });
      expect(model).toBe(mockGeminiInstance);
    });

    it('should create Anthropic model with streaming enabled', () => {
      const mockAnthropicInstance = {
        streamTokens: jest.fn(),
      };
      (
        ChatAnthropic as jest.MockedClass<typeof ChatAnthropic>
      ).mockImplementation(() => mockAnthropicInstance as any);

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
      expect(() => service.getChatModel('fast', 'unsupported' as any)).toThrow(
        InternalServerErrorException,
      );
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
              fast: undefined,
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
      const tokenCallback = jest.fn();
      const mockStreamResponse = [
        { delta: { content: 'Hello' } },
        { delta: { content: ' world' } },
        { delta: { content: '!' } },
      ];

      const mockOpenAIInstance = {
        streamTokens: jest.fn().mockImplementation(async function* () {
          for (const chunk of mockStreamResponse) {
            tokenCallback(chunk.delta.content);
            yield chunk;
          }
        }),
      };

      (ChatOpenAI as jest.MockedClass<typeof ChatOpenAI>).mockImplementation(
        () => mockOpenAIInstance as any,
      );

      const llm = service.getChatModel('fast', 'openai', { streaming: true });

      // Test the streamTokens method if it exists on the model
      if ('streamTokens' in llm && typeof llm.streamTokens === 'function') {
        const stream = llm.streamTokens('Hello');

        // Consume the stream
        for await (const chunk of stream) {
          // The tokenCallback should be called during streaming
        }
      }

      expect(tokenCallback).toHaveBeenCalledTimes(3);
      expect(tokenCallback).toHaveBeenNthCalledWith(1, 'Hello');
      expect(tokenCallback).toHaveBeenNthCalledWith(2, ' world');
      expect(tokenCallback).toHaveBeenNthCalledWith(3, '!');
    });

    it('should call streamTokens and assert token callback is hit for Gemini', async () => {
      const tokenCallback = jest.fn();
      const mockStreamResponse = [
        { delta: { content: 'Hello' } },
        { delta: { content: ' from' } },
        { delta: { content: ' Gemini' } },
      ];

      const mockGeminiInstance = {
        streamTokens: jest.fn().mockImplementation(async function* () {
          for (const chunk of mockStreamResponse) {
            tokenCallback(chunk.delta.content);
            yield chunk;
          }
        }),
      };

      (
        ChatGoogleGenerativeAI as jest.MockedClass<
          typeof ChatGoogleGenerativeAI
        >
      ).mockImplementation(() => mockGeminiInstance as any);

      const llm = service.getChatModel('fast', 'gemini', { streaming: true });

      // Test the streamTokens method if it exists on the model
      if ('streamTokens' in llm && typeof llm.streamTokens === 'function') {
        const stream = llm.streamTokens('Hello');

        // Consume the stream
        for await (const chunk of stream) {
          // The tokenCallback should be called during streaming
        }
      }

      expect(tokenCallback).toHaveBeenCalledTimes(3);
      expect(tokenCallback).toHaveBeenNthCalledWith(1, 'Hello');
      expect(tokenCallback).toHaveBeenNthCalledWith(2, ' from');
      expect(tokenCallback).toHaveBeenNthCalledWith(3, ' Gemini');
    });

    it('should call streamTokens and assert token callback is hit for Anthropic', async () => {
      const tokenCallback = jest.fn();
      const mockStreamResponse = [
        { delta: { content: 'Hello' } },
        { delta: { content: ' from' } },
        { delta: { content: ' Claude' } },
      ];

      const mockAnthropicInstance = {
        streamTokens: jest.fn().mockImplementation(async function* () {
          for (const chunk of mockStreamResponse) {
            tokenCallback(chunk.delta.content);
            yield chunk;
          }
        }),
      };

      (
        ChatAnthropic as jest.MockedClass<typeof ChatAnthropic>
      ).mockImplementation(() => mockAnthropicInstance as any);

      const llm = service.getChatModel('fast', 'anthropic', {
        streaming: true,
      });

      // Test the streamTokens method if it exists on the model
      if ('streamTokens' in llm && typeof llm.streamTokens === 'function') {
        const stream = llm.streamTokens('Hello');

        // Consume the stream
        for await (const chunk of stream) {
          // The tokenCallback should be called during streaming
        }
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
});
