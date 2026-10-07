import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import {
  JobProviderError,
  JobProviderErrorKind,
  ProviderBudgetExceededError,
  UnknownJobSourceError,
} from '../shared/errors/job-errors';
import {
  jobNotFoundError,
  jobsHttpError,
  mapJobsError,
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
    });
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
