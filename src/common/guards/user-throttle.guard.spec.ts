import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  Throttle,
  ThrottlerException,
  ThrottlerStorageService,
} from '@nestjs/throttler';
import { USER_THROTTLER_NAME, UserThrottlerGuard } from './user-throttle.guard';

class TestController {
  @Throttle({ [USER_THROTTLER_NAME]: { limit: 2, ttl: 60_000 } })
  limited() {
    return undefined;
  }

  unlimited() {
    return undefined;
  }
}

describe('UserThrottlerGuard', () => {
  let storage: ThrottlerStorageService;
  let guard: UserThrottlerGuard;

  beforeEach(async () => {
    storage = new ThrottlerStorageService();
    guard = new UserThrottlerGuard(storage, new Reflector());
    await guard.onModuleInit();
  });

  afterEach(() => {
    storage.onApplicationShutdown();
  });

  const contextFor = (
    handler: () => undefined,
    req: { user?: { auth0_user_id: string }; ip: string },
  ) =>
    ({
      getHandler: () => handler,
      getClass: () => TestController,
      switchToHttp: () => ({
        getRequest: () => ({ headers: {}, ...req }),
        getResponse: () => ({ header: jest.fn() }),
      }),
    }) as unknown as ExecutionContext;

  const limited = TestController.prototype.limited;
  const unlimited = TestController.prototype.unlimited;

  it('blocks a user over the limit of the route, whatever the IP', async () => {
    const user = { auth0_user_id: 'auth0|a' };

    await expect(
      guard.canActivate(contextFor(limited, { user, ip: '1.1.1.1' })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(contextFor(limited, { user, ip: '2.2.2.2' })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(contextFor(limited, { user, ip: '3.3.3.3' })),
    ).rejects.toBeInstanceOf(ThrottlerException);
  });

  it('counts each user on their own, also behind one IP', async () => {
    const ip = '1.1.1.1';
    const user = (id: string) => ({ user: { auth0_user_id: id }, ip });
    await guard.canActivate(contextFor(limited, user('auth0|a')));
    await guard.canActivate(contextFor(limited, user('auth0|a')));

    await expect(
      guard.canActivate(contextFor(limited, user('auth0|b'))),
    ).resolves.toBe(true);
  });

  it('uses its own default limit on a route without @Throttle options', async () => {
    const user = { auth0_user_id: 'auth0|a' };

    for (let i = 0; i < 60; i++) {
      await guard.canActivate(contextFor(unlimited, { user, ip: 'x' }));
    }

    await expect(
      guard.canActivate(contextFor(unlimited, { user, ip: 'x' })),
    ).rejects.toBeInstanceOf(ThrottlerException);
  });

  it('falls back to the IP when there is no user', async () => {
    await guard.canActivate(contextFor(limited, { ip: '1.1.1.1' }));
    await guard.canActivate(contextFor(limited, { ip: '1.1.1.1' }));

    await expect(
      guard.canActivate(contextFor(limited, { ip: '1.1.1.1' })),
    ).rejects.toBeInstanceOf(ThrottlerException);
    await expect(
      guard.canActivate(contextFor(limited, { ip: '9.9.9.9' })),
    ).resolves.toBe(true);
  });
});
