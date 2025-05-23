import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger, // Import NestJS Logger
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  // Inject Logger. Replace with Winston logger if available globally or via DI
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest();
    const response = ctx.getResponse();

    const httpStatus =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const errorMessage =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Internal server error';

    const errorDetails =
      exception instanceof Error ? exception.stack : JSON.stringify(exception);

    // Log the error (replace console.log with Winston logger)
    this.logger.error(
      `HTTP Status: ${httpStatus} Error Message: ${JSON.stringify(errorMessage)} Path: ${httpAdapter.getRequestUrl(request)}`,
      errorDetails, // Include stack trace or full error object
    );

    const responseBody = {
      statusCode: httpStatus,
      timestamp: new Date().toISOString(),
      path: httpAdapter.getRequestUrl(request),
      message: errorMessage,
    };

    httpAdapter.reply(response, responseBody, httpStatus);
  }
}
