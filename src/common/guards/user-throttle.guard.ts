import { Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerStorage,
  ThrottlerGuard,
  ThrottlerStorage,
} from '@nestjs/throttler';

interface RequestWithUser {
  user?: {
    auth0_user_id?: string;
  };
  ip: string;
}

/** The name of the throttler this guard applies, for `@Throttle({ user: ... })`. */
export const USER_THROTTLER_NAME = 'user';

/**
 * A per-user rate limit for one route. The global `CustomThrottlerGuard`
 * runs before the JWT guard, so it can only key by IP; this guard is used on
 * the route after `AuthGuard('jwt')` and keys by `auth0_user_id`.
 *
 * It applies one throttler of its own, named {@link USER_THROTTLER_NAME}, so
 * the global guard's throttlers (short, medium, long) ignore its `@Throttle`
 * options and the route keeps the app-wide IP limits.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    // Explicit: a subclass inherits the parent's injection tokens by index,
    // so the parent's storage token would otherwise stay on this slot.
    @Inject(Reflector) reflector: Reflector,
  ) {
    super(
      {
        throttlers: [{ name: USER_THROTTLER_NAME, ttl: 60_000, limit: 60 }],
      },
      storageService,
      reflector,
    );
  }

  protected getTracker(req: RequestWithUser): Promise<string> {
    return Promise.resolve(req.user?.auth0_user_id || req.ip);
  }
}
