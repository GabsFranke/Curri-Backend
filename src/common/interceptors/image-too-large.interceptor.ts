import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Observable, catchError, throwError } from 'rxjs';

/**
 * Multer answers a file over the size limit with a 413; the API answers
 * every invalid image with a 400.
 */
@Injectable()
export class ImageTooLargeInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(
        catchError((error: unknown) =>
          throwError(() =>
            error instanceof PayloadTooLargeException
              ? new BadRequestException('Each image must be at most 5 MB')
              : error,
          ),
        ),
      );
  }
}
