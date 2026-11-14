import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import {
  JobProviderError,
  JobProviderErrorKind,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../shared/errors/job-errors';
import {
  accountNotFoundError,
  jobNotFoundError,
  JobsErrorCode,
  jobsHttpError,
  mapJobsError,
  runNotFound,
} from './jobs-http-errors';

describe('jobsHttpError', () => {
  it('builds an HttpException with the contract body', () => {
    const error = jobsHttpError(
      'MATCH_LIMIT_EXCEEDED',
      HttpStatus.BAD_REQUEST,
      'Too many jobs',
      { maxJobs: 25 },
    );

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      code: 'MATCH_LIMIT_EXCEEDED',
      message: 'Too many jobs',
      details: { maxJobs: 25 },
      params: { maxJobs: 25 },
    });
  });

  it('sends the params a translated text needs next to the details', () => {
    const error = jobsHttpError(
      'NOTHING_TO_SCORE',
      HttpStatus.CONFLICT,
      'msg',
      { alreadyQueued: 2 },
      { variant: 'queued' },
    );

    expect(error.getResponse()).toMatchObject({
      details: { alreadyQueued: 2 },
      params: { alreadyQueued: 2, variant: 'queued' },
    });
  });

  it('sends params without details when only params are given', () => {
    const body = jobsHttpError(
      'DRAFT_EMPTY',
      HttpStatus.BAD_REQUEST,
      'msg',
      undefined,
      { variant: 'save' },
    ).getResponse();

    expect(body).not.toHaveProperty('details');
    expect(body).toMatchObject({ params: { variant: 'save' } });
  });

  it('omits details when none are given', () => {
    expect(
      jobsHttpError(
        'MATCH_IN_PROGRESS',
        HttpStatus.CONFLICT,
        'Busy',
      ).getResponse(),
    ).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'MATCH_IN_PROGRESS',
      message: 'Busy',
    });
  });

  // Every row has 4 items: jest treats a 4th parameter missing from a row as `done`.
  it.each<
    [JobsErrorCode, HttpStatus, string, Record<string, unknown> | undefined]
  >([
    ['SEARCH_IN_PROGRESS', HttpStatus.CONFLICT, 'Conflict', { runId: 'r-1' }],
    ['DRAFT_EMPTY', HttpStatus.BAD_REQUEST, 'Bad Request', undefined],
    ['RUN_NOT_FOUND', HttpStatus.NOT_FOUND, 'Not Found', undefined],
    ['TAILOR_IN_PROGRESS', HttpStatus.CONFLICT, 'Conflict', undefined],
  ])(
    'builds the v2 code %s with status %i',
    (code, status, reason, details) => {
      const error = jobsHttpError(code, status, 'msg', details);

      expect(error.getStatus()).toBe(status);
      expect(error.getResponse()).toEqual({
        statusCode: status,
        error: reason,
        code,
        message: 'msg',
        ...(details ? { details, params: details } : {}),
      });
    },
  );

  it('no longer accepts the removed v1 limit codes', () => {
    // @ts-expect-error SAVED_JOBS_LIMIT is not a v2 code (checked by tsc)
    const savedLimitCode: JobsErrorCode = 'SAVED_JOBS_LIMIT';
    // @ts-expect-error HIDDEN_JOBS_LIMIT is not a v2 code (checked by tsc)
    const hiddenLimitCode: JobsErrorCode = 'HIDDEN_JOBS_LIMIT';

    expect([savedLimitCode, hiddenLimitCode]).toHaveLength(2);
  });

  it('builds the 404 JOB_NOT_FOUND error', () => {
    const error = jobNotFoundError();

    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual({
      statusCode: 404,
      error: 'Not Found',
      code: 'JOB_NOT_FOUND',
      message: 'Job not found',
    });
  });

  it('builds the 404 RUN_NOT_FOUND error', () => {
    const error = runNotFound();

    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual({
      statusCode: 404,
      error: 'Not Found',
      code: 'RUN_NOT_FOUND',
      message: 'Run not found',
    });
  });

  it('builds the 404 ACCOUNT_NOT_FOUND error', () => {
    const error = accountNotFoundError();

    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual({
      statusCode: 404,
      error: 'Not Found',
      code: 'ACCOUNT_NOT_FOUND',
      message: 'Your account could not be found. Sign in again.',
    });
  });
});

describe('mapJobsError', () => {
  it('maps UnknownJobSourceError to 400 UNKNOWN_SOURCE', () => {
    const mapped = mapJobsError(
      new UnknownJobSourceError('nope'),
    ) as HttpException;

    expect(mapped.getStatus()).toBe(400);
    expect(mapped.getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      code: 'UNKNOWN_SOURCE',
      message: 'Unknown job source: nope',
      params: { source: 'nope' },
    });
  });

  it.each<JobProviderErrorKind>([
    'rate_limited',
    'timeout',
    'http',
    'invalid_response',
    'not_configured',
  ])(
    'maps JobProviderError(%s) to 503 PROVIDER_UNAVAILABLE without the upstream message',
    (kind) => {
      const mapped = mapJobsError(
        new JobProviderError('jsearch', kind, 'upstream said key=abc123', {
          status: 500,
        }),
      ) as HttpException;

      expect(mapped.getStatus()).toBe(503);
      expect(mapped.getResponse()).toMatchObject({
        statusCode: 503,
        error: 'Service Unavailable',
        code: 'PROVIDER_UNAVAILABLE',
        details: { provider: 'jsearch' },
      });
      expect(JSON.stringify(mapped.getResponse())).not.toContain('abc123');
    },
  );

  it('maps ProviderBudgetExceededError to 429 PROVIDER_BUDGET_EXCEEDED', () => {
    const mapped = mapJobsError(
      new ProviderBudgetExceededError(120),
    ) as HttpException;

    expect(mapped.getStatus()).toBe(429);
    expect(mapped.getResponse()).toMatchObject({
      statusCode: 429,
      error: 'Too Many Requests',
      code: 'PROVIDER_BUDGET_EXCEEDED',
      details: { retryAfterSeconds: 120 },
    });
  });

  it('returns other errors unchanged', () => {
    const plain = new Error('boom');
    const http = new NotFoundException();

    expect(mapJobsError(plain)).toBe(plain);
    expect(mapJobsError(http)).toBe(http);
    expect(mapJobsError('text')).toBe('text');
  });
});
