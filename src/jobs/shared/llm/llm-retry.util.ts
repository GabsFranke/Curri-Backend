/**
 * Retry for LLM calls that the provider throttled.
 *
 * Bedrock answers bursts beyond the account's per-minute quota with a
 * ThrottlingException ("Too many requests, please wait before trying
 * again"). The request was rejected before any work, so it costs nothing and
 * is safe to repeat. Every other error is rethrown at once.
 */

export interface ThrottleRetryOptions {
  /** Retries after the first attempt. Default {@link DEFAULT_THROTTLE_RETRIES}. */
  retries?: number;
  /** Wait before the first retry; doubles each time. */
  baseDelayMs?: number;
  /** Upper bound for a single backoff, before jitter is added. */
  maxDelayMs?: number;
  /** Called before each wait, for logging. */
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable for tests; returns a value in [0, 1). */
  random?: () => number;
}

export const DEFAULT_THROTTLE_RETRIES = 4;
const DEFAULT_BASE_DELAY_MS = 2000;
const DEFAULT_MAX_DELAY_MS = 20000;

const THROTTLE_MESSAGE =
  /too many requests|throttl|rate exceeded|rate limit|slow down/i;

/** Whether `error` is a provider throttle (HTTP 429 or a throttling error). */
export function isThrottlingError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as {
    name?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  if (
    candidate.name === 'ThrottlingException' ||
    candidate.name === 'TooManyRequestsException'
  ) {
    return true;
  }
  if (
    candidate.status === 429 ||
    candidate.statusCode === 429 ||
    candidate.$metadata?.httpStatusCode === 429
  ) {
    return true;
  }
  return (
    typeof candidate.message === 'string' &&
    THROTTLE_MESSAGE.test(candidate.message)
  );
}

/**
 * Runs `call`, retrying with exponential backoff (plus up to 25% jitter, so
 * parallel callers spread out) while it fails with a throttling error.
 */
export async function withThrottleRetry<T>(
  call: () => Promise<T>,
  options: ThrottleRetryOptions = {},
): Promise<T> {
  const retries = options.retries ?? DEFAULT_THROTTLE_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;

  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= retries || !isThrottlingError(error)) {
        throw error;
      }
      const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      const delayMs = Math.round(backoff * (1 + 0.25 * random()));
      options.onRetry?.(attempt + 1, delayMs, error);
      await sleep(delayMs);
    }
  }
}
