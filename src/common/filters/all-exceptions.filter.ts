import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Request, Response } from 'express'; // Import Request and Response from express
import { LoggerService } from 'src/logger/logger.service';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  // Inject Logger. Replace with Winston logger if available globally or via DI
  private readonly logger = new LoggerService();

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {
    this.logger.setContext(AllExceptionsFilter.name);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    const httpStatus =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // Only an HttpException's response reaches the client; any other
    // error's message may name internals, so it is logged, not sent.
    let errorMessage: string | object = 'Internal server error';
    let loggedMessage: string = errorMessage;
    if (exception instanceof HttpException) {
      errorMessage = exception.getResponse();
      loggedMessage =
        typeof errorMessage === 'string'
          ? errorMessage
          : JSON.stringify(errorMessage);
    } else if (exception instanceof Error) {
      loggedMessage = exception.message;
    }

    const errorDetails =
      exception instanceof Error ? exception.stack : JSON.stringify(exception);

    const requestUrl: string = httpAdapter.getRequestUrl(request) as string;
    // The same ids the client sees (X-Request-Id) and the account, so a
    // reported failure finds its log line
    const requestId = response.getHeader('X-Request-Id');
    const logged = {
      message: `HTTP Status: ${httpStatus} Error Message: ${loggedMessage} Path: ${requestUrl}`,
      userId: request.user?.auth0_user_id,
      requestId: typeof requestId === 'string' ? requestId : undefined,
    };
    // A refused request is the client's doing: a warning without a stack
    if (httpStatus < 500) {
      this.logger.warn(logged);
    } else {
      this.logger.error(logged, errorDetails);
    }

    const responseBody = {
      statusCode: httpStatus,
      timestamp: new Date().toISOString(),
      path: requestUrl, // Now known to be a string
      message: errorMessage,
    };

    httpAdapter.reply(response, responseBody, httpStatus);
  }
}
