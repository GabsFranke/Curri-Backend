import { Test, TestingModule } from '@nestjs/testing';
import { TokenUsageExtractorService } from '../services/token-usage-extractor.service';
import { LoggerService } from '../../../logger/logger.service';

/**
 * Test suite for multi-model token usage extraction and billing
 *
 * Tests the extraction of token usage from different LLM response formats
 * (OpenAI, Anthropic, Google) to ensure proper billing per chunk.
 */
describe('TokenUsageExtractorService - Multi-Model Billing', () => {
  let service: TokenUsageExtractorService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokenUsageExtractorService,
        {
          provide: LoggerService,
          useValue: {
            setPath: jest.fn(),
            log: jest.fn(),
            debug: jest.fn(),
            error: jest.fn(),
            warn: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TokenUsageExtractorService>(
      TokenUsageExtractorService,
    );
  });

  describe('extractTokenUsageFromChunk', () => {
    it('should extract token usage from response_metadata format', () => {
      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              tokenUsage: {
                promptTokens: 100,
                completionTokens: 50,
              },
              model_name: 'gpt-4o',
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(nodeOutput);

      expect(result).toEqual({
        model: 'gpt-4o',
        promptTokens: 100,
        completionTokens: 50,
      });
    });

    it('should extract token usage from usage_metadata format', () => {
      const nodeOutput = {
        messages: [
          {
            usage_metadata: {
              input_tokens: 200,
              output_tokens: 100,
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(
        nodeOutput,
        'claude-3-5-sonnet-20241022',
      );

      expect(result).toEqual({
        model: 'claude-3-5-sonnet-20241022',
        promptTokens: 200,
        completionTokens: 100,
      });
    });

    it('should return null when no token usage is found', () => {
      const nodeOutput = {
        messages: [
          {
            content: 'Some message without token usage',
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(nodeOutput);

      expect(result).toBeNull();
    });

    it('should use fallback model name when not in metadata', () => {
      const nodeOutput = {
        messages: [
          {
            usage_metadata: {
              input_tokens: 150,
              output_tokens: 75,
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(
        nodeOutput,
        'gemini-1.5-pro',
      );

      expect(result).toEqual({
        model: 'gemini-1.5-pro',
        promptTokens: 150,
        completionTokens: 75,
      });
    });
  });
});
