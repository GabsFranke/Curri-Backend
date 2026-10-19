import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AIMessageChunk } from '@langchain/core/messages';
import { TokenUsageExtractorService } from '../services/token-usage-extractor.service';
import { LoggerService } from '../../../logger/logger.service';
import { BillingService } from '../../../billing/billing.service';
import { PrismaService } from '../../../database/prisma.service';
import {
  BEDROCK_CLAUDE_HAIKU_5_5,
  BEDROCK_CLAUDE_SONNET_5_5,
  BEDROCK_SETTINGS,
} from '../../../models-config/providers/bedrock';
import {
  GPT_5_MINI,
  OPENAI_SETTINGS,
} from '../../../models-config/providers/openai';
import {
  ANTHROPIC_SETTINGS,
  CLAUDE_HAIKU,
  CLAUDE_SONNET,
} from '../../../models-config/providers/anthropic';
import { resolveProviderCost } from '../../../models-config/utils';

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

  describe('prompt cache tokens', () => {
    const bedrockModel = 'us.anthropic.claude-haiku-5-5';

    it('reads cache reads from the streamed Bedrock usage under response_metadata.metadata', () => {
      // Shape of a streamed ChatBedrockConverse message on a cache hit
      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              metadata: {
                usage: {
                  inputTokens: 124,
                  outputTokens: 200,
                  totalTokens: 10510,
                  cacheReadInputTokens: 10186,
                  cacheWriteInputTokens: 0,
                },
              },
            },
            usage_metadata: {
              input_tokens: 124,
              output_tokens: 200,
              input_token_details: {},
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(
        nodeOutput,
        bedrockModel,
      );

      expect(result).toEqual({
        model: bedrockModel,
        promptTokens: 124,
        completionTokens: 200,
        cacheReadTokens: 10186,
      });
      expect(result).not.toHaveProperty('cacheWriteTokens');
    });

    it('reads cache writes from the non-streamed Bedrock usage under response_metadata.usage', () => {
      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              usage: {
                inputTokens: 50,
                outputTokens: 20,
                cacheReadInputTokens: 0,
                cacheWriteInputTokens: 6000,
              },
            },
            usage_metadata: { input_tokens: 50, output_tokens: 20 },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(
        nodeOutput,
        bedrockModel,
      );

      expect(result).toEqual({
        model: bedrockModel,
        promptTokens: 50,
        completionTokens: 20,
        cacheWriteTokens: 6000,
      });
    });

    it("takes Bedrock's inputTokens as the prompt even when input_tokens counts the cache", () => {
      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              metadata: {
                usage: {
                  inputTokens: 124,
                  outputTokens: 200,
                  cacheReadInputTokens: 10186,
                  cacheWriteInputTokens: 0,
                },
              },
            },
            usage_metadata: {
              input_tokens: 10310,
              output_tokens: 200,
              input_token_details: { cache_read: 10186 },
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(
        nodeOutput,
        bedrockModel,
      );

      expect(result?.promptTokens).toBe(124);
      expect(result?.cacheReadTokens).toBe(10186);
    });

    it('ignores LangChain input_token_details and takes input_tokens as the prompt', () => {
      const nodeOutput = {
        messages: [
          {
            usage_metadata: {
              input_tokens: 1500,
              output_tokens: 100,
              input_token_details: { cache_read: 1000, cache_creation: 200 },
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(
        nodeOutput,
        'claude-sonnet-5-5',
      );

      expect(result).toEqual({
        model: 'claude-sonnet-5-5',
        promptTokens: 1500,
        completionTokens: 100,
      });
    });

    it('takes the real prompt count from a streamed Gemini message whose chunks each repeat cache_read', () => {
      // @langchain/google-genai sends each chunk's input_tokens as the change
      // since the last chunk, but repeats cachedContentTokenCount as
      // cache_read on every chunk; concat sums it to 3x the real count
      const chunks = [
        { input_tokens: 12000, output_tokens: 10 },
        { input_tokens: 0, output_tokens: 20 },
        { input_tokens: 0, output_tokens: 30 },
      ].map(
        ({ input_tokens, output_tokens }) =>
          new AIMessageChunk({
            content: 'part',
            usage_metadata: {
              input_tokens,
              output_tokens,
              total_tokens: input_tokens + output_tokens,
              input_token_details: { cache_read: 8000 },
            },
          }),
      );
      const finalMessage = chunks
        .slice(1)
        .reduce((merged, chunk) => merged.concat(chunk), chunks[0]);
      expect(finalMessage.usage_metadata?.input_token_details?.cache_read).toBe(
        24000,
      );

      const result = service.extractTokenUsageFromChunk(
        { messages: [finalMessage] },
        'gemini-2.5-flash',
      );

      expect(result).toEqual({
        model: 'gemini-2.5-flash',
        promptTokens: 12000,
        completionTokens: 60,
      });
    });

    it('keeps the whole OpenAI tokenUsage prompt count when input_token_details reports a cache read', () => {
      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              tokenUsage: { promptTokens: 2000, completionTokens: 50 },
              model_name: 'gpt-5-mini',
            },
            usage_metadata: {
              input_tokens: 2000,
              output_tokens: 50,
              input_token_details: { cache_read: 1536 },
            },
          },
        ],
      };

      const result = service.extractTokenUsageFromChunk(nodeOutput);

      expect(result).toEqual({
        model: 'gpt-5-mini',
        promptTokens: 2000,
        completionTokens: 50,
      });
    });
  });

  describe('billing the extracted cache tokens', () => {
    let billing: BillingService;
    // A Bedrock model priced with no cache prices ($1 / 1M input, $5 / 1M
    // output), such as one named by BEDROCK_*_MODEL_NAME
    const UNCACHED_MODEL = 'us.example.model-without-cache-prices';

    beforeEach(async () => {
      // Costs resolved through the provider settings, as the llm config does
      const llmConfig = {
        costs: {
          bedrock: {
            ...Object.fromEntries(
              [BEDROCK_CLAUDE_SONNET_5_5.id, BEDROCK_CLAUDE_HAIKU_5_5.id].map(
                (id) => [id, resolveProviderCost(BEDROCK_SETTINGS, id)],
              ),
            ),
            [UNCACHED_MODEL]: {
              promptTokensPerDollar: 1000000,
              completionTokensPerDollar: 200000,
            },
          },
          openai: {
            [GPT_5_MINI.id]: resolveProviderCost(
              OPENAI_SETTINGS,
              GPT_5_MINI.id,
            ),
          },
          anthropic: Object.fromEntries(
            [CLAUDE_HAIKU.id, CLAUDE_SONNET.id].map((id) => [
              id,
              resolveProviderCost(ANTHROPIC_SETTINGS, id),
            ]),
          ),
        },
        fallbackPricing: {
          modelName: 'fallback',
          promptTokensPerDollar: 200000, // $5 / 1M
          completionTokensPerDollar: 66666,
        },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          BillingService,
          { provide: PrismaService, useValue: {} },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn((key: string) => {
                if (key === 'llm') return llmConfig;
                if (key === 'billing') return { markupPercentage: 20 };
                return null;
              }),
            },
          },
          {
            provide: LoggerService,
            useValue: {
              log: jest.fn(),
              debug: jest.fn(),
              warn: jest.fn(),
              error: jest.fn(),
            },
          },
        ],
      }).compile();

      billing = module.get<BillingService>(BillingService);
    });

    // A streamed ChatBedrockConverse message with its usage
    const bedrockChunk = (usage: {
      inputTokens: number;
      outputTokens: number;
      cacheReadInputTokens: number;
      cacheWriteInputTokens: number;
    }) => ({
      messages: [
        {
          response_metadata: { metadata: { usage } },
          usage_metadata: {
            input_tokens: usage.inputTokens,
            output_tokens: usage.outputTokens,
          },
        },
      ],
    });

    const billChunk = (
      nodeOutput: Record<string, unknown>,
      model?: string,
    ): number => {
      const usage = service.extractTokenUsageFromChunk(nodeOutput, model);
      if (!usage) throw new Error('No token usage extracted');
      return billing.calculateCostInCents(usage).toNumber();
    };

    it('bills Sonnet 5.5 cache tokens at its cache prices', () => {
      const cents = billChunk(
        bedrockChunk({
          inputTokens: 0,
          outputTokens: 0,
          cacheReadInputTokens: 10000,
          cacheWriteInputTokens: 10000,
        }),
        BEDROCK_CLAUDE_SONNET_5_5.id,
      );

      // Reads: 10000 * $0.11 / 1M = $0.0011 (0.05x the $2.20 input price)
      // Writes: 10000 * $2.75 / 1M = $0.0275
      // Base cost $0.0286, with 20% markup $0.03432 = 3.432 cents
      expect(cents).toBe(3.432);
    });

    it('moves a Haiku 5.5 call to the long-context cache prices once prompt plus cache passes 100k', () => {
      const usage = {
        inputTokens: 2000,
        outputTokens: 1000,
        cacheWriteInputTokens: 0,
      };

      const shortContext = billChunk(
        bedrockChunk({ ...usage, cacheReadInputTokens: 50000 }),
        BEDROCK_CLAUDE_HAIKU_5_5.id,
      );
      const longContext = billChunk(
        bedrockChunk({ ...usage, cacheReadInputTokens: 100000 }),
        BEDROCK_CLAUDE_HAIKU_5_5.id,
      );

      // 52,000 input tokens: 2000 * $0.11 / 1M + 1000 * $0.55 / 1M
      //   + 50000 * $0.011 / 1M = $0.00132, with markup $0.001584
      expect(shortContext).toBe(0.1584);
      // 102,000 input tokens: 2000 * $0.55 / 1M + 1000 * $2.75 / 1M
      //   + 100000 * $0.055 / 1M = $0.00935, with markup $0.01122
      expect(longContext).toBe(1.122);
    });

    it('bills reads at the full prompt rate and writes at 1.25x for a model without cache prices', () => {
      const cents = billChunk(
        bedrockChunk({
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadInputTokens: 10000,
          cacheWriteInputTokens: 4000,
        }),
        UNCACHED_MODEL,
      );

      // $1 / 1M input, $5 / 1M output:
      // (1000 + 10000 + 4000 * 1.25) * $1 / 1M + 200 * $5 / 1M = $0.017
      // With 20% markup: $0.0204 = 2.04 cents
      expect(cents).toBe(2.04);
    });

    it('bills Claude 5.5 on the Anthropic API at its list prices', () => {
      // An Anthropic API message: usage_metadata only
      const chunk = (inputTokens: number, outputTokens: number) => ({
        messages: [
          {
            usage_metadata: {
              input_tokens: inputTokens,
              output_tokens: outputTokens,
            },
          },
        ],
      });

      // Haiku 5.5: 2000 * $0.10 / 1M + 1000 * $0.50 / 1M = $0.0007,
      // with markup $0.00084
      expect(billChunk(chunk(2000, 1000), CLAUDE_HAIKU.id)).toBe(0.084);
      // Over 100k prompt tokens: 150000 * $0.50 / 1M + 1000 * $2.50 / 1M
      //   = $0.0775, with markup $0.093
      expect(billChunk(chunk(150000, 1000), CLAUDE_HAIKU.id)).toBe(9.3);
      // Sonnet 5.5: 10000 * $2 / 1M + 1000 * $10 / 1M = $0.03, with markup
      // $0.036
      expect(billChunk(chunk(10000, 1000), CLAUDE_SONNET.id)).toBe(3.6);
    });

    it('bills an OpenAI automatic cache hit at the full prompt rate', () => {
      const nodeOutput = {
        messages: [
          {
            response_metadata: {
              tokenUsage: { promptTokens: 2000, completionTokens: 50 },
              model_name: GPT_5_MINI.id,
            },
            usage_metadata: {
              input_tokens: 2000,
              output_tokens: 50,
              input_token_details: { cache_read: 1536 },
            },
          },
        ],
      };

      const usage = service.extractTokenUsageFromChunk(nodeOutput);
      expect(usage).not.toHaveProperty('cacheReadTokens');
      expect(usage).not.toHaveProperty('cacheWriteTokens');

      // gpt-5-mini at $0.25 / 1M input, $2 / 1M output:
      // 2000 * $0.25 / 1M + 50 * $2 / 1M = $0.0006
      // With 20% markup: $0.00072 = 0.072 cents
      expect(billChunk(nodeOutput)).toBe(0.072);
    });

    it('bills fallback cache reads at its prompt rate and writes at 1.25x it', () => {
      const cents = billChunk(
        bedrockChunk({
          inputTokens: 1000,
          outputTokens: 0,
          cacheReadInputTokens: 10000,
          cacheWriteInputTokens: 800,
        }),
        'us.anthropic.unpriced-model',
      );

      // Fallback at $5 / 1M: (1000 + 10000 + 800 * 1.25) * $5 / 1M = $0.06
      // With 20% markup: $0.072 = 7.2 cents
      expect(cents).toBe(7.2);
    });
  });
});
