import { ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  isTrustedSsrRequest,
  type TrackerRequest,
} from '../../jobs/public/public-throttle.util';

interface RequestWithUser {
  user?: {
    sub: string;
  };
  ip: string;
}

export const SKIP_THROTTLE_FOR_SSR_KEY = 'skipThrottleForSsr';

/**
 * The route is not throttled for the Next.js SSR server (a valid
 * `x-curri-ssr-key`, see `isTrustedSsrRequest`), whose cached fetches
 * cannot carry the visitor's IP; every other request is throttled as usual.
 */
export const SkipThrottleForSsr = () =>
  SetMetadata(SKIP_THROTTLE_FOR_SSR_KEY, true);

@Injectable()
export class CustomThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: RequestWithUser): Promise<string> {
    // Use user ID if authenticated, otherwise fall back to IP
    return Promise.resolve(req.user?.sub || req.ip);
  }

  // shouldSkip is the per-request hook throttler v6 offers: @Throttle has no
  // per-route skipIf, and a route guard would run after this global one.
  protected shouldSkip(context: ExecutionContext): Promise<boolean> {
    const forSsr = this.reflector.getAllAndOverride<boolean>(
      SKIP_THROTTLE_FOR_SSR_KEY,
      [context.getHandler(), context.getClass()],
    );
    return Promise.resolve(
      !!forSsr &&
        isTrustedSsrRequest(
          context.switchToHttp().getRequest<TrackerRequest>(),
        ),
    );
  }
}
