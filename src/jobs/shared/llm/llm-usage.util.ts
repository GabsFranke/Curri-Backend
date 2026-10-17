import { TokenUsage } from '../../../billing/dto/token-usage.dto';

/**
 * Rough characters-per-token ratio, used when a provider reports no usage at
 * all and by the match cost estimate. It errs on the high side for English
 * text, so an estimated charge is never wildly below the real one.
 */
export const CHARS_PER_TOKEN = 4;

/** A non-negative finite number, or null for anything else. */
function readCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

/** Read a nested object property without trusting the shape. */
function readObject(
  value: unknown,
  key: string,
): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  const child = (value as Record<string, unknown>)[key];
  return typeof child === 'object' && child !== null
    ? (child as Record<string, unknown>)
    : null;
}

/**
 * A usage pair read from one metadata shape, or null when that shape is absent
 * or reports nothing. A reported total of zero is treated as absent: every
 * real call consumes prompt tokens, so zero means the provider did not fill
 * the field in.
 */
function readPair(
  source: Record<string, unknown> | null,
  promptKey: string,
  completionKey: string,
): { promptTokens: number; completionTokens: number } | null {
  if (!source) return null;
  const promptTokens = readCount(source[promptKey]);
  const completionTokens = readCount(source[completionKey]);
  if (promptTokens === null && completionTokens === null) return null;

  const pair = {
    promptTokens: promptTokens ?? 0,
    completionTokens: completionTokens ?? 0,
  };
  return pair.promptTokens + pair.completionTokens > 0 ? pair : null;
}

/**
 * Token usage of one LangChain chat call, for billing.
 *
 * `LlmProxyService` returns the raw model, so usage has to be read off the
 * returned `AIMessage`. Providers disagree on where they put it, so the same
 * order as the summarization agent is used:
 * 1. `response_metadata.tokenUsage.{promptTokens, completionTokens}`
 * 2. `usage_metadata.{input_tokens, output_tokens}`
 * 3. an estimate of `ceil(chars / 4)` over the prompt and completion text
 *
 * @param response - the value returned by `model.invoke(...)`
 * @param modelName - billed model name, see {@link resolveModelName}
 * @param fallbackText - the exact prompt and completion text, for the estimate
 */
export function readTokenUsage(
  response: unknown,
  modelName: string,
  fallbackText: { prompt: string; completion: string },
): TokenUsage {
  const reported =
    readPair(
      readObject(readObject(response, 'response_metadata'), 'tokenUsage'),
      'promptTokens',
      'completionTokens',
    ) ??
    readPair(
      readObject(response, 'usage_metadata'),
      'input_tokens',
      'output_tokens',
    );

  if (reported) return { ...reported, model: modelName };

  return {
    promptTokens: Math.ceil(fallbackText.prompt.length / CHARS_PER_TOKEN),
    completionTokens: Math.ceil(
      fallbackText.completion.length / CHARS_PER_TOKEN,
    ),
    model: modelName,
  };
}

/**
 * The model name a LangChain chat model instance was built with.
 *
 * OpenAI and Anthropic clients expose `modelName`, Gemini and Bedrock expose
 * `model`. An unknown name still bills, through the fallback pricing in
 * `BillingService`.
 */
export function resolveModelName(model: unknown): string {
  if (typeof model !== 'object' || model === null) return 'unknown';
  const record = model as Record<string, unknown>;

  for (const key of ['modelName', 'model']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return 'unknown';
}
