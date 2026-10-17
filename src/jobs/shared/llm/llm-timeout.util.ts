/**
 * Timeout of the model calls of the match pipeline.
 *
 * `LlmProxyService.getChatModel` builds the Bedrock client with no request
 * timeout, and a match run's heartbeat renews its lease on a timer whatever
 * its progress, so a call that never answers would keep its run `running`
 * until the process dies, and hold its slot of the process-wide extraction
 * or judge limiter meanwhile.
 */

/**
 * Longest one model call of a requirement extraction or a judge call may
 * take before it is aborted: 2 minutes. A judge reply is capped at
 * `JUDGE_MAX_TOKENS` output tokens and an extraction reply is one short
 * JSON object, so a call still unanswered by then is taken as hung. It
 * stays below the 5 minute timeout `LlmProxyService` gives the clients it
 * sets one on. Each call (a retry of a throttled call too) gets its own.
 */
export const MODEL_CALL_TIMEOUT_MS = 120_000;

/**
 * The signal to pass to one model call's `invoke`: aborted once
 * {@link MODEL_CALL_TIMEOUT_MS} has passed, or as soon as `signal` (the
 * caller's own cancel signal, a match run's lease, when there is one) is
 * aborted, with that signal's reason. Create it right before the call, so
 * the timeout counts from the call's start. An aborted call rejects like
 * any other failed call.
 */
export function modelCallSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(MODEL_CALL_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
