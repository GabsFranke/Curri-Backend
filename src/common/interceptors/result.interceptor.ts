import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpException, // Import HttpException
  InternalServerErrorException, // Import for safety
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { Result } from '../types/result.type'; // Adjusted path
import { LoggerService } from 'src/logger/logger.service';

@Injectable() // Default E to HttpException for clarity
// Input can be Result<T,E> or T
export class ResultInterceptor<T, E extends Error = HttpException>
  implements NestInterceptor<Result<T, E> | T, T>
{
  private readonly logger = new LoggerService();

  constructor() {
    this.logger.setPath('common/interceptors');
    this.logger.setContext(ResultInterceptor.name);
  }

  intercept(
    context: ExecutionContext,
    next: CallHandler<Result<T, E> | T>, // Specify CallHandler's expected type
  ): Observable<T> {
    return next.handle().pipe(
      map((data: Result<T, E> | T) => {
        // Explicitly type data
        // Check if data is an object and has 'success' and 'error'/'data' properties
        // This check also acts as a type guard for Result<T,E>
        if (
          data &&
          typeof data === 'object' &&
          'success' in data &&
          (data.success === true || data.success === false) // More robust check for the boolean
        ) {
          const result = data as Result<T, E>; // Now safer due to the refined check
          if (!result.success) {
            // result.error should be an instance of HttpException as per our service refactoring
            if (result.error instanceof HttpException) {
              throw result.error;
            } else {
              // This case should be rare if services adhere to the pattern.
              // Log it and throw a generic InternalServerErrorException.
              this.logger.error(
                `ResultInterceptor: Non-HttpException error encountered in Result: ${result.error?.message}`,
                result.error?.stack,
              );
              throw new InternalServerErrorException(
                'An unexpected error type was returned by the service.',
              );
            }
          }
          return result.data;
        }
        // If data was of type T (not Result<T,E>), it's passed through here.
        // The type assertion to T is safe because if it were Result<T,E> and success=true,
        // result.data (which is T) would have been returned.
        // If it were Result<T,E> and success=false, an error would have been thrown.
        return data; // Pass through if not a Result object that was handled
      }),
    );
  }
}
