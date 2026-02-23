import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { randomUUID } from 'crypto';
import { RequestContextService } from './request-context.service';
import type { Request, Response } from 'express';;
import { AppUser } from '@prisma/client';

// Extend Express Request type to include our custom user
declare module 'express' {
  interface Request {
    user?: AppUser;
  }
}

@Injectable()
export class RequestContextInterceptor implements NestInterceptor {
  constructor(private readonly contextService: RequestContextService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();

    const requestContext = {
      userId: request.user?.auth0_user_id,
      requestId: (request.headers['x-request-id'] as string) || randomUUID(),
      traceId: (request.headers['x-trace-id'] as string) || undefined,
    };

    // Set request ID in response header for client tracking
    // Only set if headers haven't been sent yet (important for SSE streams)
    if (!response.headersSent) {
      response.setHeader('X-Request-Id', requestContext.requestId);
    }

    // Run the handler within this context
    return new Observable((subscriber) => {
      this.contextService.run(requestContext, () => {
        next.handle().subscribe({
          next: (value) => subscriber.next(value),
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        });
      });
    });
  }
}
