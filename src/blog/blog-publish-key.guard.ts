import { createHash, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../logger/logger.service';

/**
 * Lets a request through only with `Authorization: Bearer
 * <BLOG_PUBLISH_API_KEY>`. Fails closed: with the key unset, every request
 * gets a 401. Unlike `ApiKeyGuard`, it ignores `@Public()`: the blog's write
 * routes carry that mark too, and this key is their only protection.
 */
@Injectable()
export class BlogPublishKeyGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const expectedKey = this.configService.get<string>('BLOG_PUBLISH_API_KEY');
    if (!expectedKey) {
      this.logger.warn(
        'BLOG_PUBLISH_API_KEY is not set: blog publishing is refused',
      );
      throw new UnauthorizedException('Invalid API key');
    }

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    const match = value ? /^Bearer +(\S+)\s*$/i.exec(value) : null;
    if (!match || !constantTimeEquals(match[1], expectedKey)) {
      throw new UnauthorizedException('Invalid API key');
    }
    return true;
  }
}

/**
 * timingSafeEqual needs equal lengths: comparing digests keeps the time
 * independent of the key's length and content.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}
