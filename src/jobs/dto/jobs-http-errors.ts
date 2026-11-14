import { HttpException, HttpStatus } from '@nestjs/common';
import {
  JobProviderError,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../shared/errors/job-errors';

/**
 * Machine-readable jobs error codes (v2 contract 3.1):
 * - `JOB_NOT_FOUND` 404: posting not in the user's feed; public: unknown job
 * - `UNKNOWN_SOURCE` 400: public endpoints only
 * - `PROVIDER_UNAVAILABLE` 503: public detail provider fallback failed
 * - `PROVIDER_BUDGET_EXCEEDED` 429: `details.retryAfterSeconds`
 * - `MATCH_LIMIT_EXCEEDED` 400: `details.maxJobs`
 * - `MATCH_IN_PROGRESS` 409: a billed query suggestion is running (only from
 *   `search-draft/suggest`; match runs queue instead)
 * - `MATCH_QUEUE_FULL` 409: too many match runs or postings already wait
 *   (`details.maxRuns`, `details.maxJobs`)
 * - `NOTHING_TO_SCORE` 409: every selected posting is already queued or
 *   scoring (`details.alreadyQueued`, `details.runId` when one run holds
 *   them all), or cannot be scored (`details.unscorable`: only a short
 *   excerpt, or too little description)
 * - `ESTIMATE_CHANGED` 409: the estimate is now above `maxCostCents`
 *   (`details.estimatedCostCents`)
 * - `RUN_NOT_CANCELLABLE` 409: the match run is no longer queued
 *   (`details.status`)
 * - `FREE_MATCH_UNAVAILABLE` 409: `expectFree` could not be honoured (no
 *   free score left)
 * - `SEARCH_IN_PROGRESS` 409: `details.runId` of the active search run
 * - `DRAFT_EMPTY` 400: search run or saved search with no draft queries
 * - `LOCATION_REQUIRED` 400: search run with no draft Location
 * - `RUN_NOT_FOUND` 404: run id unknown or owned by another user
 * - `TAILOR_IN_PROGRESS` 409: another tailor for the same posting is running
 * - `SAVED_SEARCHES_LIMIT` 409, `SAVED_SEARCH_NOT_FOUND` 404
 * - `MANUAL_POSTINGS_LIMIT` 409: the user keeps the most pasted jobs
 *   allowed (`details.maxPostings`)
 * - `TAILOR_TARGET_INVALID` 400: exactly one of templateId / cvId
 * - `TEMPLATE_NOT_FOUND` 404
 * - `CV_NOT_FOUND` 404: the CV to tailor is not the user's
 * - `UNKNOWN_CURRENCY` 400: a salary currency with no exchange rate
 *   (`details.currency`)
 * - `ACCOUNT_NOT_FOUND` 404: the signed-in user has no account row (for
 *   example it was deleted while a request was in flight)
 * - `DESCRIPTION_TOO_SHORT` 422: the posting cannot be scored: it only has
 *   the source's short excerpt and no pasted full description, or too
 *   little description
 * - `PROFILE_EMPTY` 422: a score request of a user whose profile has no
 *   filled section (a score compares the job with the profile), or a query
 *   suggestion with nothing to suggest from (no request, no draft searches,
 *   nothing in the profile)
 * - `STATS_UNAVAILABLE` 503: the board stats were never counted on this
 *   instance and counting them failed
 */
export type JobsErrorCode =
  | 'JOB_NOT_FOUND'
  | 'UNKNOWN_SOURCE'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_BUDGET_EXCEEDED'
  | 'MATCH_LIMIT_EXCEEDED'
  | 'MATCH_IN_PROGRESS'
  | 'MATCH_QUEUE_FULL'
  | 'NOTHING_TO_SCORE'
  | 'ESTIMATE_CHANGED'
  | 'RUN_NOT_CANCELLABLE'
  | 'FREE_MATCH_UNAVAILABLE'
  | 'SEARCH_IN_PROGRESS'
  | 'DRAFT_EMPTY'
  | 'LOCATION_REQUIRED'
  | 'RUN_NOT_FOUND'
  | 'TAILOR_IN_PROGRESS'
  | 'SAVED_SEARCHES_LIMIT'
  | 'SAVED_SEARCH_NOT_FOUND'
  | 'MANUAL_POSTINGS_LIMIT'
  | 'TAILOR_TARGET_INVALID'
  | 'TEMPLATE_NOT_FOUND'
  | 'CV_NOT_FOUND'
  | 'UNKNOWN_CURRENCY'
  | 'ACCOUNT_NOT_FOUND'
  | 'DESCRIPTION_TOO_SHORT'
  | 'PROFILE_EMPTY'
  | 'STATS_UNAVAILABLE';

/**
 * Body of a jobs domain error. `AllExceptionsFilter` nests it whole under the
 * envelope's `message` key (contract 3.2).
 */
export interface JobsErrorBody {
  statusCode: number;
  error: string;
  code: JobsErrorCode;
  message: string;
  details?: Record<string, unknown>;
  /** The values a translated text needs: `details` and the `params` given on top (a text `variant`). */
  params?: Record<string, unknown>;
}

/**
 * Builds a jobs domain error to `throw`:
 * `new HttpException({ statusCode, error, code, message, details? }, status)`.
 *
 * @example throw jobsHttpError('JOB_NOT_FOUND', HttpStatus.NOT_FOUND, 'Job not found');
 */
export function jobsHttpError(
  code: JobsErrorCode,
  status: HttpStatus,
  message: string,
  details?: Record<string, unknown>,
  params?: Record<string, unknown>,
): HttpException {
  const body: JobsErrorBody = {
    statusCode: status,
    error: reasonPhrase(status),
    code,
    message,
  };
  if (details) {
    body.details = details;
  }
  if (details || params) {
    body.params = { ...details, ...params };
  }
  return new HttpException(body, status);
}

/** The 404 `JOB_NOT_FOUND` error. */
export function jobNotFoundError(): HttpException {
  return jobsHttpError('JOB_NOT_FOUND', HttpStatus.NOT_FOUND, 'Job not found');
}

/**
 * The 422 `DESCRIPTION_TOO_SHORT` error: the posting cannot be scored (only
 * the source's short excerpt with no pasted full description, or too
 * little description). Pasting the full description makes it scorable.
 */
export function descriptionTooShortError(): HttpException {
  return jobsHttpError(
    'DESCRIPTION_TOO_SHORT',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'This job only has a short description. Add its full description to score it.',
  );
}

/**
 * The 422 `PROFILE_EMPTY` error: the user's profile has no filled section,
 * so there is nothing to compare a job with. Free or paid, no score is
 * made.
 */
export function profileEmptyError(): HttpException {
  return jobsHttpError(
    'PROFILE_EMPTY',
    HttpStatus.UNPROCESSABLE_ENTITY,
    'Add your profile first: a score compares the job with it.',
    undefined,
    { variant: 'score' },
  );
}

/** The 400 `UNKNOWN_CURRENCY` error: `currency` has no exchange rate. */
export function unknownCurrencyError(currency: string): HttpException {
  return jobsHttpError(
    'UNKNOWN_CURRENCY',
    HttpStatus.BAD_REQUEST,
    `No exchange rate is known for ${currency}. Pick another currency.`,
    { currency },
  );
}

/** The 404 `RUN_NOT_FOUND` error: run id unknown or owned by another user. */
export function runNotFound(): HttpException {
  return jobsHttpError('RUN_NOT_FOUND', HttpStatus.NOT_FOUND, 'Run not found');
}

/** 409 `SEARCH_IN_PROGRESS`, with `details.runId` of the active run. */
export function searchInProgressError(runId: string | null): HttpException {
  return jobsHttpError(
    'SEARCH_IN_PROGRESS',
    HttpStatus.CONFLICT,
    'A search is already running for this account.',
    runId ? { runId } : undefined,
  );
}

/** The 404 `ACCOUNT_NOT_FOUND` error: the user has no account row. */
export function accountNotFoundError(): HttpException {
  return jobsHttpError(
    'ACCOUNT_NOT_FOUND',
    HttpStatus.NOT_FOUND,
    'Your account could not be found. Sign in again.',
  );
}

/**
 * Translates shared jobs errors into HTTP errors; anything else is returned
 * unchanged. Use as `catch (error) { throw mapJobsError(error); }`.
 *
 * - `UnknownJobSourceError` -> 400 `UNKNOWN_SOURCE`
 * - `JobProviderError` (every kind) -> 503 `PROVIDER_UNAVAILABLE`. The
 *   upstream message is not exposed; only the provider source id is.
 * - `ProviderBudgetExceededError` -> 429 `PROVIDER_BUDGET_EXCEEDED`, with
 *   `details.retryAfterSeconds`.
 */
export function mapJobsError(error: unknown): unknown {
  if (error instanceof ProviderBudgetExceededError) {
    return jobsHttpError(
      'PROVIDER_BUDGET_EXCEEDED',
      HttpStatus.TOO_MANY_REQUESTS,
      'Too many job lookups in a short time. Try again in a few minutes.',
      { retryAfterSeconds: error.retryAfterSeconds },
    );
  }
  if (error instanceof UnknownJobSourceError) {
    return jobsHttpError(
      'UNKNOWN_SOURCE',
      HttpStatus.BAD_REQUEST,
      `Unknown job source: ${error.source}`,
      undefined,
      { source: error.source },
    );
  }
  if (error instanceof JobProviderError) {
    return jobsHttpError(
      'PROVIDER_UNAVAILABLE',
      HttpStatus.SERVICE_UNAVAILABLE,
      'The job provider is temporarily unavailable. Try again later.',
      { provider: error.provider },
    );
  }
  return error;
}

/** 'Not Found' for 404, 'Service Unavailable' for 503, and so on. */
function reasonPhrase(status: HttpStatus): string {
  const name: string | undefined = HttpStatus[status];
  if (!name) {
    return 'Error';
  }
  return name
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
