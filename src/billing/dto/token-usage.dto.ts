export interface TokenUsage {
  /** Input tokens billed at the full prompt rate (cached tokens excluded). */
  promptTokens: number;
  completionTokens: number;
  model: string;
  /** Input tokens read from the prompt cache. */
  cacheReadTokens?: number;
  /** Input tokens written to the prompt cache. */
  cacheWriteTokens?: number;
}
