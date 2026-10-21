import axios, { AxiosInstance } from 'axios';
import { LoggerService } from '../../../../logger/logger.service';
import { ProviderCallOptions } from '../../../interfaces/job-provider.interface';
import { JobProviderError } from '../../errors/job-errors';
import type { ProviderAllowance } from '../provider-allowance';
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

/** Longest throttle wait that is waited out and retried, by default. */
export const DEFAULT_MAX_THROTTLE_WAIT_MS = 30_000;

/** Throttle waits one call may make, by default. */
export const DEFAULT_MAX_THROTTLE_RETRIES = 2;

/**
 * Room a throttle wait must leave before the caller's deadline for the
 * retry itself; a wait that leaves less is not waited out.
 */
export const THROTTLE_RETRY_MARGIN_MS = 5_000;

/**
 * Shortest throttle wait read as a used-up rate window (an hourly or daily
 * cap) rather than a burst: a provider with an allowance then sits out
 * quietly (`quota_exhausted`) instead of failing as `rate_limited`.
 */
export const RATE_WINDOW_MIN_WAIT_MS = 5 * 60_000;

/** Most distinct refusal reasons logged; later ones only fail. */
const MAX_LOGGED_REFUSALS = 50;

/** A failed response, as {@link ProviderHttpClientConfig.classifyFailure} reads it. */
export interface FailedResponse {
  /** HTTP status. */
  status: number;
  /**
   * The response body, with the values of the sensitive parameters and of
   * the secrets blanked out.
   */
  data: unknown;
  /** The response headers (lowercase names). Never log them raw. */
  headers: Record<string, unknown>;
}

/**
 * A provider's reading of a failed response:
 * - `quota_exhausted`: its allowance is used up, until `until` (epoch ms)
 *   when known; never retried;
 * - `throttled`: too many requests for now; `waitMs` is how long to wait,
 *   when known.
 */
export type FailureVerdict =
  | { kind: 'quota_exhausted'; reason: string; until?: number }
  | { kind: 'throttled'; waitMs?: number };

/** Configuration of a {@link ProviderHttpClient}. */
export interface ProviderHttpClientConfig {
  /** Provider source id: errors and the request spacer carry it. */
  source: string;
  /** Name in messages and logs ("Himalayas API", "Jobicy API"). */
  label: string;
  /** API origin. */
  baseURL: string;
  /** The provider's logger (log lines keep its context). */
  logger: LoggerService;
  /** Minimum gap between request starts (0 disables spacing). */
  minIntervalMs: number;
  /** User-Agent of every request (default {@link PROVIDER_USER_AGENT}). */
  userAgent?: string;
  /**
   * Called with the decoded size in bytes of every response body received,
   * whatever its status, before it is parsed (the board index counts its
   * downloads); nothing is counted when unset.
   */
  onResponse?: (bytes: number) => void;
  /** Per-attempt timeout (default {@link DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS}). */
  timeoutMs?: number;
  /** Retries after a network error, a timeout or a 5xx (default 1). */
  maxRetries?: number;
  /**
   * false: an attempt that got no response in time is not retried (a
   * metered API may bill a request it answers too late). Default true.
   */
  retryTimeouts?: boolean;
  /** Wait before a retry (default 1000 ms). */
  retryDelayMs?: number;
  /**
   * Throttle wait (and pause) after a 429 without a usable `Retry-After`
   * or verdict wait (default {@link DEFAULT_RATE_LIMIT_PAUSE_MS}).
   */
  rateLimitPauseMs?: number;
  /**
   * Longest pause of every request a throttle may impose (default
   * {@link MAX_RATE_LIMIT_PAUSE_MS}).
   */
  maxRateLimitPauseMs?: number;
  /**
   * Longest throttle wait that is waited out and retried (default
   * {@link DEFAULT_MAX_THROTTLE_WAIT_MS}).
   */
  maxThrottleWaitMs?: number;
  /**
   * Throttle waits one call may make (default
   * {@link DEFAULT_MAX_THROTTLE_RETRIES}); they do not use up `maxRetries`.
   */
  maxThrottleRetries?: number;
  /**
   * Headers added to each request (credentials, `Referer`), read per
   * request; none when unset. When set, errors keep no `cause` (an axios
   * error holds the request headers).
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
   * error cause or a log line (an end user's IP, an API key). When set,
   * errors keep no `cause` (an axios error holds the request parameters).
   */
  sensitiveParams?: readonly string[];
  /**
   * Secrets sent another way (an API key in a request header), read per
   * call: their values are blanked out of every error message and log
   * line, as a response body may echo them.
   */
  secretValues?: () => string[];
  /**
   * Statuses the provider expects and handles itself (a 404 for an unknown
   * company board): failed as usual, but not logged here, so the provider
   * logs them once in its own words.
   */
  expectedStatuses?: readonly number[];
  /**
   * The provider's allowance gate. While it is closed no attempt is sent
   * (`quota_exhausted`, `notSent`); a `quota_exhausted` verdict, or a
   * throttle wait of {@link RATE_WINDOW_MIN_WAIT_MS} or more, pauses it.
   */
  allowance?: ProviderAllowance;
  /**
   * The provider's reading of a failed response (see
   * {@link FailureVerdict}). Without it, or when it returns undefined, a
   * 429 is `throttled` for its `Retry-After`, and so is a 503 with a
   * `Retry-After` header.
   */
  classifyFailure?: (failure: FailedResponse) => FailureVerdict | undefined;
}

/** Sends one attempt: the axios call of a GET or a POST. */
type SendAttempt<T> = (
  signal: AbortSignal | undefined,
  headers: Record<string, string> | undefined,
) => Promise<{ data: T }>;

/**
 * The HTTP side of a job provider: one GET or POST at a time through a
 * {@link RequestSpacer} shared by every caller of the provider, with a
 * per-attempt timeout, retries after network errors, timeouts (unless
 * `retryTimeouts` is false) and 5xx, and failures mapped to
 * {@link JobProviderError} reason codes:
 *
 * - aborted (the caller's signal) or no response in time: `timeout`;
 * - a `quota_exhausted` verdict (see
 *   {@link ProviderHttpClientConfig.classifyFailure}): `quota_exhausted`,
 *   never retried, pausing the allowance when there is one; while the
 *   allowance is closed, attempts are not sent (`notSent`);
 * - throttled (a 429, a 503 with `Retry-After`, or a `throttled` verdict),
 *   waiting the verdict's wait, else the `Retry-After` (see
 *   {@link retryAfterMs}), else `rateLimitPauseMs`:
 *   1. a wait of at most `maxThrottleWaitMs` that ends more than
 *      {@link THROTTLE_RETRY_MARGIN_MS} before the deadline (room for the
 *      retry) pauses every request, is waited out and retried (at most
 *      `maxThrottleRetries` times a call, not counted in `maxRetries`); the
 *      retry takes the first slot after the pause, ahead of the callers
 *      queued meanwhile, so the wait is not lost behind them;
 *   2. with an allowance, a 429 or a provider's verdict whose wait is
 *      {@link RATE_WINDOW_MIN_WAIT_MS} or more (a used-up hourly or daily
 *      window) pauses the allowance: `quota_exhausted` (a 503 never does);
 *   3. otherwise every request is paused (at most `maxRateLimitPauseMs`;
 *      queued callers that could no longer start by their deadline fail
 *      fast as `rate_limited`): `rate_limited`;
 * - a refusal status (see {@link ProviderHttpClientConfig.refusalStatuses}):
 *   `not_configured`, with the reason from the body;
 * - anything else: `http`.
 *
 * Every attempt waits for its turn in the spacer, which refuses it when it
 * could not start before `deadline`; a call refused before its first
 * request was sent fails with `notSent`. Once `signal` is aborted the
 * request is cancelled, a throttle wait ends, and no further attempt is
 * made. Failure log lines name the request path, and for a 4xx the
 * reason its body gives ({@link refusalReason}); a status the provider
 * expects ({@link ProviderHttpClientConfig.expectedStatuses}) is not
 * logged. Values of sensitive parameters and secrets are blanked out of
 * every message and log line, and out of a failed response's body before
 * it is read, and parameters, request bodies and response headers are
 * never logged.
 * Errors keep the failed attempt as `cause` unless the request carries
 * sensitive parameters or configured headers.
 */
export class ProviderHttpClient {
  private readonly http: AxiosInstance;
  private readonly spacer: RequestSpacer;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;
  private readonly rateLimitPauseMs: number;
  private readonly maxRateLimitPauseMs: number;
  private readonly maxThrottleWaitMs: number;
  private readonly maxThrottleRetries: number;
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
    this.maxThrottleWaitMs =
      config.maxThrottleWaitMs ?? DEFAULT_MAX_THROTTLE_WAIT_MS;
    this.maxThrottleRetries =
      config.maxThrottleRetries ?? DEFAULT_MAX_THROTTLE_RETRIES;
    this.spacer = new RequestSpacer(config.source, config.minIntervalMs);
    const { onResponse } = config;
    this.http = axios.create({
      baseURL: config.baseURL,
      timeout: this.timeoutMs,
      headers: {
        'User-Agent': config.userAgent ?? PROVIDER_USER_AGENT,
        Accept: 'application/json',
      },
      ...(onResponse
        ? {
            transformResponse: [
              (data: unknown): unknown => {
                onResponse(bodyBytes(data));
                return data;
              },
              ...[axios.defaults.transformResponse ?? []].flat(),
            ],
          }
        : {}),
    });
  }

  /**
   * GET `path` with `params`, as described on the class.
   *
   * @throws JobProviderError when the request fails after its retries, the
   *   spacer or the allowance refuses it, or the caller aborts it
   */
  async get<T>(
    path: string,
    params: Record<string, string>,
    options: ProviderCallOptions = {},
  ): Promise<T> {
    return this.request<T>(
      path,
      params,
      (signal, headers) =>
        this.http.get<T>(
          path,
          headers ? { params, signal, headers } : { params, signal },
        ),
      options,
    );
  }

  /**
   * POST `body` (sent as JSON) to `path`, as described on the class. The
   * body is never logged.
   *
   * @throws JobProviderError when the request fails after its retries, the
   *   spacer or the allowance refuses it, or the caller aborts it
   */
  async post<T>(
    path: string,
    body: unknown,
    options: ProviderCallOptions = {},
  ): Promise<T> {
    return this.request<T>(
      path,
      {},
      (signal, headers) =>
        this.http.post<T>(
          path,
          body,
          headers ? { signal, headers } : { signal },
        ),
      options,
    );
  }

  /**
   * The attempt loop of {@link get} and {@link post}: `send` makes one
   * attempt; `params` are only used to blank sensitive values out.
   */
  private async request<T>(
    path: string,
    params: Record<string, string>,
    send: SendAttempt<T>,
    { signal, deadline }: ProviderCallOptions,
  ): Promise<T> {
    const { label, logger } = this.config;
    let lastError: unknown;
    let sent = false;
    let retries = 0;
    let throttleWaits = 0;
    /** Whether this attempt retries after a throttle wait (first slot). */
    let afterThrottle = false;

    for (;;) {
      this.assertAllowanceOpen(sent);
      try {
        await this.spacer.acquire({ signal, deadline, first: afterThrottle });
      } catch (error) {
        if (sent && signal?.aborted) {
          // Aborted while waiting for a retry's turn.
          break;
        }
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
      afterThrottle = false;
      if (signal?.aborted) {
        break;
      }
      // The allowance may have closed while this attempt waited its turn.
      this.assertAllowanceOpen(sent);
      try {
        const headers = this.config.requestHeaders?.();
        sent = true;
        const { data } = await send(signal, headers);
        return data;
      } catch (error) {
        lastError = error;
        if (signal?.aborted) {
          break;
        }
        const reading = this.verdictOf(error, params);
        const verdict = reading?.verdict;
        if (verdict?.kind === 'quota_exhausted') {
          throw this.quotaExhausted(verdict, error, path, params);
        }
        if (reading && verdict?.kind === 'throttled') {
          const waitMs = this.throttleWaitMs(verdict, error);
          if (
            waitMs > this.maxThrottleWaitMs ||
            throttleWaits >= this.maxThrottleRetries ||
            (deadline !== undefined &&
              Date.now() + waitMs + THROTTLE_RETRY_MARGIN_MS >= deadline)
          ) {
            throw this.throttled(waitMs, error, path, reading.mayPauseQuietly);
          }
          throttleWaits += 1;
          this.spacer.pauseUntil(Date.now() + waitMs);
          logger.warn(
            `${label} ${path} throttled (HTTP ${statusOf(error) ?? 'unknown'}); waiting ${waitMs}ms and retrying`,
          );
          // The wait is the retry's turn in the spacer: the first slot
          // after the pause, ahead of the callers queued meanwhile.
          afterThrottle = true;
          continue;
        }
        if (retries === this.maxRetries || !this.isRetryable(error)) {
          break;
        }
        logger.warn(
          this.redact(
            `${label} ${path} request failed (attempt ${retries + 1}/${this.maxRetries + 1}: ${this.describeFailure(error)}), retrying in ${this.retryDelayMs}ms...`,
            params,
          ),
        );
        retries += 1;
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

  /**
   * Refuses an attempt while the allowance is closed: `quota_exhausted`,
   * `notSent` unless an earlier attempt of the call was sent.
   */
  private assertAllowanceOpen(sent: boolean): void {
    const { allowance, source, label } = this.config;
    if (allowance && !allowance.isOpen()) {
      throw new JobProviderError(
        source,
        'quota_exhausted',
        `${label} request not sent: its allowance is used up`,
        { notSent: !sent },
      );
    }
  }

  /**
   * The verdict on a failed attempt: the provider's
   * {@link ProviderHttpClientConfig.classifyFailure}, else `throttled` for
   * a 429, or a 503 with a `Retry-After` header. Undefined for any other
   * failure, and for one without a response. Only the provider's verdict
   * or a 429 may pause the allowance quietly; a 503 says the server is
   * down, not that an allowance is used up, so it stays `rate_limited`.
   * The provider reads the body redacted ({@link redactData}).
   */
  private verdictOf(
    error: unknown,
    params: Record<string, string>,
  ): { verdict: FailureVerdict; mayPauseQuietly: boolean } | undefined {
    if (!axios.isAxiosError(error) || !error.response) {
      return undefined;
    }
    const { status } = error.response;
    const data = this.redactData(error.response.data, params);
    const headers = headersOf(error);
    const verdict = this.config.classifyFailure?.({ status, data, headers });
    if (verdict) {
      return { verdict, mayPauseQuietly: true };
    }
    const retryAfter = headers['retry-after'];
    const hasRetryAfter =
      (typeof retryAfter === 'string' && retryAfter.trim() !== '') ||
      typeof retryAfter === 'number';
    if (status === 429) {
      return { verdict: { kind: 'throttled' }, mayPauseQuietly: true };
    }
    return status === 503 && hasRetryAfter
      ? { verdict: { kind: 'throttled' }, mayPauseQuietly: false }
      : undefined;
  }

  /**
   * How long a throttled attempt should wait: the verdict's wait, else the
   * `Retry-After` header, else `rateLimitPauseMs`.
   */
  private throttleWaitMs(verdict: { waitMs?: number }, error: unknown): number {
    const { waitMs } = verdict;
    if (typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs > 0) {
      return Math.ceil(waitMs);
    }
    return retryAfterMs(
      headersOf(error)['retry-after'],
      Date.now(),
      this.rateLimitPauseMs,
      Number.POSITIVE_INFINITY,
    );
  }

  /**
   * The error of a `quota_exhausted` verdict: the allowance's (which pauses
   * it and logs), else one logged here.
   */
  private quotaExhausted(
    verdict: { reason: string; until?: number },
    error: unknown,
    path: string,
    params: Record<string, string>,
  ): JobProviderError {
    const { source, label, logger, allowance } = this.config;
    const reason = this.redact(verdict.reason, params);
    if (allowance) {
      return allowance.exhausted(reason, verdict.until);
    }
    const status = statusOf(error);
    logger.warn(
      `${label} ${path} allowance used up (HTTP ${status ?? 'unknown'}): ${reason}`,
    );
    return new JobProviderError(
      source,
      'quota_exhausted',
      `${label} allowance used up: ${reason}`,
      { status, ...this.causeOf(error) },
    );
  }

  /**
   * The error of a throttle that is not waited out: with an allowance, a
   * wait of {@link RATE_WINDOW_MIN_WAIT_MS} or more and a throttle that
   * `mayPauseQuietly` (a 429 or the provider's verdict), the allowance
   * pauses for it (`quota_exhausted`); otherwise every request pauses for
   * it, at most `maxRateLimitPauseMs` (`rate_limited`).
   */
  private throttled(
    waitMs: number,
    error: unknown,
    path: string,
    mayPauseQuietly: boolean,
  ): JobProviderError {
    const { source, label, logger, allowance } = this.config;
    if (allowance && mayPauseQuietly && waitMs >= RATE_WINDOW_MIN_WAIT_MS) {
      return allowance.exhausted('rate window used up', Date.now() + waitMs);
    }
    const status = statusOf(error);
    const pauseMs = Math.min(waitMs, this.maxRateLimitPauseMs);
    this.spacer.pauseUntil(Date.now() + pauseMs);
    logger.warn(
      `${label} ${path} rate limit exceeded (HTTP ${status ?? 'unknown'}); requests paused for ${pauseMs}ms`,
    );
    return new JobProviderError(
      source,
      'rate_limited',
      `${label} rate limit exceeded (HTTP ${status ?? 'unknown'})`,
      { status, retryAfterMs: waitMs, ...this.causeOf(error) },
    );
  }

  /**
   * Network errors, timeouts (unless `retryTimeouts` is false) and 5xx are
   * retried; 4xx are not.
   */
  private isRetryable(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return false;
    }
    const status = error.response?.status;
    if (status === undefined && isTimeout(error.code)) {
      return this.config.retryTimeouts !== false;
    }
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
   * (the log line names `path`, never the parameters; a 4xx adds the
   * reason its body gives). Throttles and used up allowances never get
   * here; an expected status is not logged.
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
      const expected =
        status !== undefined &&
        !!this.config.expectedStatuses?.includes(status);

      if (
        status !== undefined &&
        this.config.refusalStatuses?.includes(status)
      ) {
        const reason = this.redact(
          refusalReason(this.redactData(error.response?.data, params)) ??
            'no reason given',
          params,
        );
        const message = `${label} refused the request (HTTP ${status}): ${reason}`;
        const logLine = `${label} ${path} refused the request (HTTP ${status}): ${reason}`;
        if (!expected && !this.config.logRefusalsOnce) {
          logger.warn(logLine);
        } else if (
          !expected &&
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
      const said =
        status !== undefined && status >= 400 && status < 500
          ? refusalReason(this.redactData(error.response?.data, params))
          : undefined;
      if (!expected) {
        logger.warn(
          this.redact(
            `${label} ${path} error: ${detail}${said ? ` (${said})` : ''}`,
            params,
          ),
        );
      }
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

  /**
   * The error kept as cause: none when the request carries sensitive
   * parameters or configured headers (credentials).
   */
  private causeOf(error: unknown): { cause?: unknown } {
    return this.config.sensitiveParams?.length ||
      this.config.requestHeaders ||
      error === undefined
      ? {}
      : { cause: error };
  }

  /**
   * `text` with the values of the sensitive parameters and of the secrets
   * ({@link ProviderHttpClientConfig.secretValues}) blanked out.
   */
  private redact(text: string, params: Record<string, string>): string {
    return [
      ...(this.config.sensitiveParams ?? []).map((name) => params[name]),
      ...(this.config.secretValues?.() ?? []),
    ]
      .filter((value): value is string => !!value)
      .reduce((result, value) => result.split(value).join('[redacted]'), text);
  }

  /**
   * A response body with the values {@link redact} blanks out removed
   * before anything reads it, so a reason cut from it keeps no part of
   * one: a string as text, an object through its JSON text (undefined when
   * that no longer parses), anything else as it is.
   */
  private redactData(data: unknown, params: Record<string, string>): unknown {
    if (typeof data === 'string') {
      return this.redact(data, params);
    }
    if (!data || typeof data !== 'object') {
      return data;
    }
    try {
      return JSON.parse(this.redact(JSON.stringify(data), params)) as unknown;
    } catch {
      return undefined;
    }
  }
}

/**
 * The reason in a refusal body, short: the text itself, else the JSON
 * `message`, `error`, `detail` or `title`, else, when `error` is an object
 * (TheirStack's `{error: {code, title, description}}`), its `title`,
 * `description` or `message`; the first one with text wins.
 */
export function refusalReason(data: unknown): string | undefined {
  const raw =
    typeof data === 'string'
      ? data
      : (firstText(data, ['message', 'error', 'detail', 'title']) ??
        firstText(fieldOf(data, 'error'), ['title', 'description', 'message']));
  const reason = raw?.replace(/\s+/g, ' ').trim().slice(0, 200);
  return reason ? reason : undefined;
}

/** The first of `keys` of `value` (an object) holding non-blank text. */
function firstText(
  value: unknown,
  keys: readonly string[],
): string | undefined {
  return keys
    .map((key) => fieldOf(value, key))
    .find(
      (field): field is string =>
        typeof field === 'string' && field.trim() !== '',
    );
}

/** `value[key]` when `value` is an object; undefined otherwise. */
function fieldOf(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)[key]
    : undefined;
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

/** The size in bytes of a response body as received (text or bytes). */
function bodyBytes(data: unknown): number {
  if (typeof data === 'string') {
    return Buffer.byteLength(data);
  }
  return Buffer.isBuffer(data) ? data.length : 0;
}

/** The HTTP status of a failed attempt, when it got a response. */
function statusOf(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.status : undefined;
}

/** The response headers of a failed attempt; none without a response. */
function headersOf(error: unknown): Record<string, unknown> {
  return axios.isAxiosError(error) && error.response?.headers
    ? (error.response.headers as Record<string, unknown>)
    : {};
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
