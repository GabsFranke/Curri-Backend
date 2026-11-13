import {
  type ArgumentsHost,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { LoggerService } from '../../logger/logger.service';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  let logged: jest.SpyInstance;
  let warned: jest.SpyInstance;

  beforeEach(() => {
    logged = jest
      .spyOn(LoggerService.prototype, 'error')
      .mockImplementation(() => undefined);
    warned = jest
      .spyOn(LoggerService.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  /** The status and body the filter replies with for `exception`. */
  function replyTo(
    exception: unknown,
    request: object = {},
  ): {
    status: number;
    body: { statusCode: number; path: string; message: unknown };
  } {
    const reply = jest.fn();
    const adapterHost = {
      httpAdapter: { reply, getRequestUrl: () => '/api/v1/things' },
    } as unknown as HttpAdapterHost;
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({
          getHeader: (name: string) =>
            name === 'X-Request-Id' ? 'req-1' : undefined,
        }),
      }),
    } as unknown as ArgumentsHost;

    new AllExceptionsFilter(adapterHost).catch(exception, host);

    const [, body, status] = reply.mock.calls[0] as [
      unknown,
      { statusCode: number; path: string; message: unknown },
      number,
    ];
    return { status, body };
  }

  it('answers an unexpected error with a generic 500 and logs its message', () => {
    const { status, body } = replyTo(
      new Error('connect ECONNREFUSED 10.0.0.5:5432 (user_content.secrets)'),
    );

    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(body).toMatchObject({
      statusCode: 500,
      path: '/api/v1/things',
      message: 'Internal server error',
    });
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('connect ECONNREFUSED 10.0.0.5:5432'),
      }),
      expect.any(String),
    );
    expect(warned).not.toHaveBeenCalled();
  });

  it('answers a thrown non-error with the generic 500', () => {
    const { status, body } = replyTo({ secret: 'value' });

    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(body.message).toBe('Internal server error');
  });

  it("passes an HttpException's response through with its status", () => {
    const { status, body } = replyTo(new NotFoundException('Job not found'));

    expect(status).toBe(HttpStatus.NOT_FOUND);
    expect(body.message).toEqual({
      statusCode: 404,
      error: 'Not Found',
      message: 'Job not found',
    });
  });

  it('logs a 4xx as a warning without a stack, with the user and request ids', () => {
    replyTo(new NotFoundException('Job not found'), {
      user: { auth0_user_id: 'auth0|1' },
    });

    expect(logged).not.toHaveBeenCalled();
    expect(warned).toHaveBeenCalledTimes(1);
    expect(warned).toHaveBeenCalledWith({
      message: expect.stringContaining('HTTP Status: 404'),
      userId: 'auth0|1',
      requestId: 'req-1',
    });
  });

  it('logs a 5xx as an error with the stack and the ids', () => {
    replyTo(new Error('boom'), { user: { auth0_user_id: 'auth0|2' } });

    expect(warned).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'auth0|2', requestId: 'req-1' }),
      expect.stringContaining('boom'),
    );
  });
});
