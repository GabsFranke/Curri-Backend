import { HttpException, HttpStatus } from '@nestjs/common';
import {
  JobProviderError,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../shared/errors/job-errors';

/** Machine-readable jobs error codes (contract 3.1, C6 and section 11). */
export type JobsErrorCode =
  | 'JOB_NOT_FOUND'
  | 'UNKNOWN_SOURCE'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_BUDGET_EXCEEDED'
  | 'MATCH_LIMIT_EXCEEDED'
  | 'MATCH_IN_PROGRESS'
  | 'FREE_MATCH_UNAVAILABLE'
  | 'SAVED_SEARCHES_LIMIT'
  | 'SAVED_SEARCH_NOT_FOUND'
  | 'SAVED_JOBS_LIMIT'
  | 'HIDDEN_JOBS_LIMIT'
  | 'TAILOR_TARGET_INVALID'
  | 'TEMPLATE_NOT_FOUND';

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
  return new HttpException(body, status);
}

/** The 404 `JOB_NOT_FOUND` error. */
export function jobNotFoundError(): HttpException {
  return jobsHttpError('JOB_NOT_FOUND', HttpStatus.NOT_FOUND, 'Job not found');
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
