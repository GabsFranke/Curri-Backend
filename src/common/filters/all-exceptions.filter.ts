import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Request, Response } from 'express'; // Import Request and Response from express
import { LoggerService } from 'src/logger/logger.service';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  // Inject Logger. Replace with Winston logger if available globally or via DI
  private readonly logger = new LoggerService();

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {
    this.logger.setPath('common/filters');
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

    let errorMessage: string | object = 'Internal server error';
    if (exception instanceof HttpException) {
      const excResponse = exception.getResponse();
      errorMessage =
        typeof excResponse === 'string' ? excResponse : excResponse;
    } else if (exception instanceof Error) {
      errorMessage = exception.message;
    }

    const errorDetails =
      exception instanceof Error ? exception.stack : JSON.stringify(exception);

    const requestUrl: string = httpAdapter.getRequestUrl(request) as string;
    // Log the error (replace console.log with Winston logger)
    this.logger.error(
      `HTTP Status: ${httpStatus} Error Message: ${typeof errorMessage === 'string' ? errorMessage : JSON.stringify(errorMessage)} Path: ${requestUrl}`,
      errorDetails, // Include stack trace or full error object
    );

    const responseBody = {
      statusCode: httpStatus,
      timestamp: new Date().toISOString(),
      path: requestUrl, // Now known to be a string
      message: errorMessage,
    };

    httpAdapter.reply(response, responseBody, httpStatus);
  }
}
