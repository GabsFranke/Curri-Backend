/**
 * Why a provider call failed.
 *
 * - `rate_limited`: the upstream API throttled the call (HTTP 429, a 503
 *   with `Retry-After`, or the provider's own signal) for longer than the
 *   HTTP client waits.
 * - `timeout`: the request (or the search service's per-call guard) timed out.
 * - `http`: any other transport or HTTP failure.
 * - `invalid_response`: the upstream answered, but not in the expected shape.
 * - `not_configured`: the provider is missing required configuration
 *   (for example an API key) and cannot make calls at all.
 * - `quota_exhausted`: the provider's allowance (a monthly quota, or an
 *   hourly or daily cap) is used up; it sits out until the allowance
 *   refills. Never shown to the user.
 */
export type JobProviderErrorKind =
  | 'rate_limited'
  | 'timeout'
  | 'http'
  | 'invalid_response'
  | 'not_configured'
  | 'quota_exhausted';

/**
 * Thrown by a {@link JobProvider} when a call fails.
 *
 * Providers never swallow failures into an empty result: an outage and
 * "nothing matched" must look different to the search service, which reports
 * provider failures as `degraded` results.
 */
export class JobProviderError extends Error {
  /** Source id of the provider that failed (e.g. `"himalayas"`). */
  readonly provider: string;
  readonly kind: JobProviderErrorKind;
  /** Upstream HTTP status, when there was one. */
  readonly status?: number;
  /**
   * True when no request reached the provider (its request queue refused
   * the call, or the caller gave up before its turn); false otherwise.
   */
  readonly notSent: boolean;
  /**
   * For `rate_limited`: how long the throttle asked to wait (its
   * `Retry-After`, else the HTTP client's default pause), in ms.
   */
  readonly retryAfterMs?: number;

  constructor(
    provider: string,
    kind: JobProviderErrorKind,
    message: string,
    options: {
      status?: number;
      cause?: unknown;
      notSent?: boolean;
      retryAfterMs?: number;
    } = {},
  ) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'JobProviderError';
    this.provider = provider;
    this.kind = kind;
    this.status = options.status;
    this.notSent = options.notSent === true;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Thrown when a job is requested from a source no provider is registered for. */
export class UnknownJobSourceError extends Error {
  readonly source: string;

  constructor(source: string) {
    super(`Unknown job source: ${source}`);
    this.name = 'UnknownJobSourceError';
    this.source = source;
  }
}

/**
 * Thrown when a user has used up their provider call budget: too many
 * metered provider requests (search cache misses, job lookups) in the
 * current window. Cached results never count.
 */
export class ProviderBudgetExceededError extends Error {
  /** Seconds until the user's current budget window ends. */
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super('Provider call budget exceeded');
    this.name = 'ProviderBudgetExceededError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
