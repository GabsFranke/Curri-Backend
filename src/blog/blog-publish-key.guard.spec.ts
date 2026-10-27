import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { LoggerService } from '../logger/logger.service';
import { BlogPublishKeyGuard } from './blog-publish-key.guard';

const KEY = 'k'.repeat(64);

function contextWith(authorization?: string | string[]): ExecutionContext {
  const headers = authorization === undefined ? {} : { authorization };
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

describe('BlogPublishKeyGuard', () => {
  let key: string | undefined;
  const config = {
    get: jest.fn((name: string) =>
      name === 'BLOG_PUBLISH_API_KEY' ? key : undefined,
    ),
  } as unknown as ConfigService;
  const logger = { warn: jest.fn() } as unknown as LoggerService;
  const guard = new BlogPublishKeyGuard(config, logger);

  beforeEach(() => {
    key = KEY;
  });

  it('lets the right key through', () => {
    expect(guard.canActivate(contextWith(`Bearer ${KEY}`))).toBe(true);
  });

  it('takes the scheme in any case, and the first of repeated headers', () => {
    expect(guard.canActivate(contextWith(`bearer ${KEY}`))).toBe(true);
    expect(guard.canActivate(contextWith([`Bearer ${KEY}`, 'Bearer x']))).toBe(
      true,
    );
  });

  it('refuses every request when the key is unset, and says so in the log', () => {
    for (const unset of [undefined, '']) {
      key = unset;
      expect(() => guard.canActivate(contextWith(`Bearer ${KEY}`))).toThrow(
        UnauthorizedException,
      );
      expect(() => guard.canActivate(contextWith('Bearer '))).toThrow(
        UnauthorizedException,
      );
    }
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('BLOG_PUBLISH_API_KEY is not set'),
    );
  });

  it('refuses a request without the header', () => {
    expect(() => guard.canActivate(contextWith())).toThrow(
      UnauthorizedException,
    );
  });

  it('refuses another scheme or a malformed header', () => {
    for (const header of [
      `Basic ${KEY}`,
      KEY,
      'Bearer',
      'Bearer ',
      `Bearer ${KEY} extra`,
    ]) {
      expect(() => guard.canActivate(contextWith(header))).toThrow(
        UnauthorizedException,
      );
    }
  });

  it('refuses a wrong key, of the same length or another one', () => {
    for (const wrong of ['x'.repeat(64), KEY.slice(1), `${KEY}k`]) {
      expect(() => guard.canActivate(contextWith(`Bearer ${wrong}`))).toThrow(
        UnauthorizedException,
      );
    }
  });
});
