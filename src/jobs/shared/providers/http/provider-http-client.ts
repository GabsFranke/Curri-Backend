import axios, { AxiosInstance } from 'axios';
import { LoggerService } from '../../../../logger/logger.service';
import { ProviderCallOptions } from '../../../interfaces/job-provider.interface';
import { JobProviderError } from '../../errors/job-errors';
import {
  DEFAULT_RATE_LIMIT_PAUSE_MS,
  MAX_RATE_LIMIT_PAUSE_MS,
  RequestSpacer,
  retryAfterMs,
} from '../request-spacer';

/** User-Agent of every provider request. */
export const PROVIDER_USER_AGENT =
  'Curri-JobSearch/1.0 (server-side job search for Curri)';

/** Per-attempt timeout when a provider sets none. */
export const DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS = 15000;

/** Most distinct refusal reasons logged; later ones only fail. */
const MAX_LOGGED_REFUSALS = 50;

/** Configuration of a {@link ProviderHttpClient}. */
export interface ProviderHttpClientConfig {
  /** Provider source id: errors and the request spacer carry it. */
  source: string;
  /** Name in messages and logs ("Himalayas API", "Fantastic.jobs"). */
  label: string;
  /** API origin. */
  baseURL: string;
  /** The provider's logger (log lines keep its context). */
  logger: LoggerService;
  /** Minimum gap between request starts (0 disables spacing). */
  minIntervalMs: number;
  /** Per-attempt timeout (default {@link DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS}). */
  timeoutMs?: number;
  /** Retries after a network error, a timeout or a 5xx (default 1). */
  maxRetries?: number;
  /** Wait before a retry (default 1000 ms). */
  retryDelayMs?: number;
  /**
   * Pause after a 429 without a usable `Retry-After` (default
   * {@link DEFAULT_RATE_LIMIT_PAUSE_MS}).
   */
  rateLimitPauseMs?: number;
  /** Longest pause a `Retry-After` may impose (default {@link MAX_RATE_LIMIT_PAUSE_MS}). */
  maxRateLimitPauseMs?: number;
  /**
   * Headers added to each request (credentials, `Referer`), read per
   * request; none when unset.
   */
  requestHeaders?: () => Record<string, string>;
  /**
   * Statuses that mean the provider refuses this configuration (a bad
   * key, an unregistered server IP): `not_configured` instead of `http`.
   */
  refusalStatuses?: readonly number[];
  /** Log each distinct refusal reason once rather than every time. */
  logRefusalsOnce?: boolean;
  /**
   * Query parameters whose values must never reach an error message, an
   * error cause or a log line (an end user's IP). When set, errors keep no
   * `cause` (an axios error holds the request parameters).
   */
  sensitiveParams?: readonly string[];
}

/**
 * The HTTP side of a job provider: one GET at a time through a
 * {@link RequestSpacer} shared by every caller of the provider, with a
 * per-attempt timeout, retries after network errors, timeouts and 5xx, a
 * pause of every request after a 429 (its `Retry-After`, see
 * {@link retryAfterMs}; queued callers fail fast as `rate_limited`), and
 * failures mapped to {@link JobProviderError} reason codes:
 *
 * - aborted (the caller's signal) or no response in time: `timeout`;
 * - 429: `rate_limited`;
 * - a refusal status (see {@link ProviderHttpClientConfig.refusalStatuses}):
 *   `not_configured`, with the reason from the body;
 * - anything else: `http`.
 *
 * Every attempt waits for its turn in the spacer, which refuses it when it
 * could not start before `deadline`; a call refused before its first
 * request was sent fails with `notSent`. Once `signal` is aborted the
 * request is cancelled and no further attempt is made. Failure log lines
 * name the request path; values of sensitive parameters are blanked out of
 * every message and log line, and parameters are never logged.
 */
export class ProviderHttpClient {
  private readonly http: AxiosInstance;
  private readonly spacer: RequestSpacer;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;
  private readonly rateLimitPauseMs: number;
  private readonly maxRateLimitPauseMs: number;
  /** Refusal reasons already logged. */
  private readonly loggedRefusals = new Set<string>();

  constructor(private readonly config: ProviderHttpClientConfig) {
    this.timeoutMs = config.timeoutMs ?? DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS;
    this.maxRetries = config.maxRetries ?? 1;
    this.retryDelayMs = config.retryDelayMs ?? 1000;
    this.rateLimitPauseMs =
      config.rateLimitPauseMs ?? DEFAULT_RATE_LIMIT_PAUSE_MS;
    this.maxRateLimitPauseMs =
      config.maxRateLimitPauseMs ?? MAX_RATE_LIMIT_PAUSE_MS;
    this.spacer = new RequestSpacer(config.source, config.minIntervalMs);
    this.http = axios.create({
      baseURL: config.baseURL,
      timeout: this.timeoutMs,
      headers: {
        'User-Agent': PROVIDER_USER_AGENT,
        Accept: 'application/json',
      },
    });
  }

  /**
   * GET `path` with `params`, as described on the class.
   *
   * @throws JobProviderError when the request fails after its retries, the
   *   spacer refuses it, or the caller aborts it
   */
  async get<T>(
    path: string,
    params: Record<string, string>,
    { signal, deadline }: ProviderCallOptions = {},
  ): Promise<T> {
    const { label, logger } = this.config;
    let lastError: unknown;
    let sent = false;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        await this.spacer.acquire({ signal, deadline });
      } catch (error) {
        if (!sent && error instanceof JobProviderError) {
          throw new JobProviderError(
            error.provider,
            error.kind,
            error.message,
            {
              notSent: true,
            },
          );
        }
        throw error;
      }
      if (signal?.aborted) {
        break;
      }
      try {
        const headers = this.config.requestHeaders?.();
        sent = true;
        const { data } = await this.http.get<T>(
          path,
          headers ? { params, signal, headers } : { params, signal },
        );
        return data;
      } catch (error) {
        lastError = error;
        if (
          signal?.aborted ||
          attempt === this.maxRetries ||
          !this.isRetryable(error)
        ) {
          break;
        }
        logger.warn(
          this.redact(
            `${label} ${path} request failed (attempt ${attempt + 1}/${this.maxRetries + 1}: ${this.describeFailure(error)}), retrying in ${this.retryDelayMs}ms...`,
            params,
          ),
        );
        await delay(this.retryDelayMs, signal);
        if (signal?.aborted) {
          break;
        }
      }
    }

    if (signal?.aborted) {
      throw new JobProviderError(
        this.config.source,
        'timeout',
        `${label} request was aborted`,
        { ...this.causeOf(lastError), notSent: !sent },
      );
    }
    throw this.toProviderError(lastError, path, params);
  }

  /** Network errors, timeouts and 5xx are retried; 4xx (429 too) are not. */
  private isRetryable(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return false;
    }
    const status = error.response?.status;
    return status === undefined || status >= 500;
  }

  /** Why one attempt failed, short enough for the retry log line. */
  private describeFailure(error: unknown): string {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      if (status !== undefined) {
        return `HTTP ${status}`;
      }
      if (isTimeout(error.code)) {
        return `no response within ${this.timeoutMs}ms`;
      }
      return error.code ?? error.message;
    }
    return error instanceof Error ? error.message : 'unknown error';
  }

  /**
   * Classify a request failure as a {@link JobProviderError} and log it
   * (the log line names `path`, never the parameters).
   */
  private toProviderError(
    error: unknown,
    path: string,
    params: Record<string, string>,
  ): JobProviderError {
    const { source, label, logger } = this.config;
    const cause = this.causeOf(error);

    if (axios.isAxiosError(error)) {
      const status = error.response?.status;

      if (status === 429) {
        const pauseMs = retryAfterMs(
          error.response?.headers?.['retry-after'],
          Date.now(),
          this.rateLimitPauseMs,
          this.maxRateLimitPauseMs,
        );
        this.spacer.pauseUntil(Date.now() + pauseMs);
        logger.warn(
          `${label} ${path} rate limit exceeded (HTTP 429); requests paused for ${pauseMs}ms`,
        );
        return new JobProviderError(
          source,
          'rate_limited',
          `${label} rate limit exceeded (HTTP 429)`,
          { status, ...cause },
        );
      }

      if (
        status !== undefined &&
        this.config.refusalStatuses?.includes(status)
      ) {
        const reason = this.redact(
          refusalReason(error.response?.data) ?? 'no reason given',
          params,
        );
        const message = `${label} refused the request (HTTP ${status}): ${reason}`;
        const logLine = `${label} ${path} refused the request (HTTP ${status}): ${reason}`;
        if (!this.config.logRefusalsOnce) {
          logger.warn(logLine);
        } else if (
          !this.loggedRefusals.has(reason) &&
          this.loggedRefusals.size < MAX_LOGGED_REFUSALS
        ) {
          this.loggedRefusals.add(reason);
          logger.warn(logLine);
        }
        return new JobProviderError(source, 'not_configured', message, {
          status,
          ...cause,
        });
      }

      if (status === undefined && isTimeout(error.code)) {
        logger.warn(`${label} ${path} request timed out`);
        return new JobProviderError(
          source,
          'timeout',
          `${label} request timed out`,
          cause,
        );
      }

      const detail = `HTTP ${status ?? 'unknown'}: ${error.message}`;
      logger.warn(this.redact(`${label} ${path} error: ${detail}`, params));
      return new JobProviderError(
        source,
        'http',
        this.redact(`${label} error: ${detail}`, params),
        { status, ...cause },
      );
    }

    const reason = error instanceof Error ? error.message : 'unknown error';
    logger.warn(this.redact(`${label} ${path} error: ${reason}`, params));
    return new JobProviderError(
      source,
      'http',
      this.redact(`${label} error: ${reason}`, params),
      cause,
    );
  }

  /** The error kept as cause: none when the request carries sensitive values. */
  private causeOf(error: unknown): { cause?: unknown } {
    return this.config.sensitiveParams?.length || error === undefined
      ? {}
      : { cause: error };
  }

  /** `text` with the values of the sensitive parameters blanked out. */
  private redact(text: string, params: Record<string, string>): string {
    return (this.config.sensitiveParams ?? [])
      .map((name) => params[name])
      .filter((value): value is string => !!value)
      .reduce((result, value) => result.split(value).join('[redacted]'), text);
  }
}

/** The reason in a refusal body (text, or JSON `message`/`error`/`detail`/`title`), short. */
export function refusalReason(data: unknown): string | undefined {
  const raw =
    typeof data === 'string'
      ? data
      : data && typeof data === 'object'
        ? ['message', 'error', 'detail', 'title']
            .map((key) => (data as Record<string, unknown>)[key])
            .find((value): value is string => typeof value === 'string')
        : undefined;
  const reason = raw?.replace(/\s+/g, ' ').trim().slice(0, 200);
  return reason ? reason : undefined;
}

/** A non-negative integer from the environment, else `fallback`. */
export function readNonNegativeInt(
  raw: string | undefined,
  fallback: number,
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

/** The lowercase hostname of a URL, or undefined when it is not one. */
export function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

function isTimeout(code: string | undefined): boolean {
  return code === 'ECONNABORTED' || code === 'ETIMEDOUT';
}

/**
 * Promise-based delay for retry backoff. Resolves early, and clears its
 * timer, when `signal` is aborted.
 */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
