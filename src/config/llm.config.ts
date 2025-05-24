import { registerAs } from '@nestjs/config';

export interface LlmCost {
  promptTokensPerDollar: number;
  completionTokensPerDollar: number;
}

export interface LlmProviderCosts {
  [modelName: string]: LlmCost;
}

export interface AllLlmCosts {
  openai?: LlmProviderCosts;
  gemini?: LlmProviderCosts;
  // Add other providers as needed
}

export default registerAs('llm', (): AllLlmCosts => {
  const costs: AllLlmCosts = {};

  // OpenAI Costs
  if (process.env.OPENAI_API_KEY) {
    costs.openai = {
      gpt_3_5_turbo: {
        promptTokensPerDollar: parseFloat(
          process.env.OPENAI_GPT_3_5_TURBO_PROMPT_TOKENS_PER_DOLLAR ||
            '1000000',
        ), // 1M tokens per $ (e.g., $0.000001 per token)
        completionTokensPerDollar: parseFloat(
          process.env.OPENAI_GPT_3_5_TURBO_COMPLETION_TOKENS_PER_DOLLAR ||
            '500000',
        ), // 0.5M tokens per $ (e.g., $0.000002 per token)
      },
      gpt_4: {
        promptTokensPerDollar: parseFloat(
          process.env.OPENAI_GPT_4_PROMPT_TOKENS_PER_DOLLAR || '33333',
        ), // ~33k tokens per $ (e.g., $0.00003 per token)
        completionTokensPerDollar: parseFloat(
          process.env.OPENAI_GPT_4_COMPLETION_TOKENS_PER_DOLLAR || '16666',
        ), // ~16k tokens per $ (e.g., $0.00006 per token)
      },
      gpt_4_turbo: {
        promptTokensPerDollar: parseFloat(
          process.env.OPENAI_GPT_4_TURBO_PROMPT_TOKENS_PER_DOLLAR || '100000',
        ), // 100k tokens per $ (e.g., $0.00001 per token)
        completionTokensPerDollar: parseFloat(
          process.env.OPENAI_GPT_4_TURBO_COMPLETION_TOKENS_PER_DOLLAR ||
            '33333',
        ), // ~33k tokens per $ (e.g., $0.00003 per token)
      },
      // Add other OpenAI models as needed
    };
  }

  // Gemini Costs (Example, adjust as per actual Gemini pricing if available via env vars)
  if (process.env.GEMINI_API_KEY) {
    costs.gemini = {
      gemini_pro: {
        promptTokensPerDollar: parseFloat(
          process.env.GEMINI_PRO_PROMPT_TOKENS_PER_DOLLAR || '1000000',
        ),
        completionTokensPerDollar: parseFloat(
          process.env.GEMINI_PRO_COMPLETION_TOKENS_PER_DOLLAR || '500000',
        ),
      },
      // Add other Gemini models as needed
    };
  }

  // Fallback or direct cost per token if preferred
  // This structure is more detailed, the one above using tokensPerDollar is often easier to get from pricing pages.
  // If you prefer direct cost per token:
  // OPENAI_GPT_3_5_TURBO_PROMPT_COST_PER_TOKEN: parseFloat(process.env.OPENAI_GPT_3_5_TURBO_PROMPT_COST_PER_TOKEN || '0.0000005'), // Example: $0.50 / 1M tokens
  // OPENAI_GPT_3_5_TURBO_COMPLETION_COST_PER_TOKEN: parseFloat(process.env.OPENAI_GPT_3_5_TURBO_COMPLETION_COST_PER_TOKEN || '0.0000015'), // Example: $1.50 / 1M tokens

  return costs;
});
