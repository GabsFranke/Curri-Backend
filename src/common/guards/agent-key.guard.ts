import { createHash, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Type,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerService } from '../../logger/logger.service';

/**
 * A guard class that lets a request through only with `Authorization: Bearer
 * <the key in config under keyName>`. Fails closed: with the key unset, every
 * request gets a 401. Unlike `ApiKeyGuard`, it ignores `@Public()`: the routes
 * it guards carry that mark too, and this key is their only protection.
 *
 * Extend the result to get a named provider (`class X extends
 * agentKeyGuard('X_KEY') {}`): the subclass inherits the constructor, so
 * Nest injects `ConfigService` and `LoggerService` as for any guard.
 */
export function agentKeyGuard(keyName: string): Type<CanActivate> {
  @Injectable()
  class AgentKeyGuard implements CanActivate {
    constructor(
      private readonly configService: ConfigService,
      private readonly logger: LoggerService,
    ) {}

    canActivate(context: ExecutionContext): boolean {
      const expectedKey = this.configService.get<string>(keyName);
      if (!expectedKey) {
        this.logger.warn(`${keyName} is not set: requests with it are refused`);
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
  return AgentKeyGuard;
}

/**
 * timingSafeEqual needs equal lengths: comparing digests keeps the time
 * independent of the key's length and content.
 */
function constantTimeEquals(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}
