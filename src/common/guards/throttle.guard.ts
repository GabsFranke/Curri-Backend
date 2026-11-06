import { createHash } from 'node:crypto';
import {
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { JwksService } from '../../auth/jwks.service';
import {
  isTrustedSsrRequest,
  type TrackerRequest,
} from '../../jobs/public/public-throttle.util';

interface RequestWithAuthorization {
  headers?: { authorization?: string };
  ip: string;
}

interface VerifiedToken {
  sub: string;
  /** Seconds since the epoch, as in the token. */
  exp: number;
}

const VERIFIED_TOKENS_MAX = 1000;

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
  private readonly jwt = new JwtService();
  private readonly issuer?: string;
  private readonly audience?: string;
  /** Tokens already verified, by hash, so a request does not pay for a signature check. */
  private readonly verified = new Map<string, VerifiedToken>();

  constructor(
    // Explicit: a subclass inherits the parent's injection tokens by index
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
    private readonly jwksService: JwksService,
    configService: ConfigService,
  ) {
    super(options, storageService, reflector);
    this.issuer = configService.get<string>('AUTH0_ISSUER_URL');
    this.audience = configService.get<string>('AUTH0_AUDIENCE');
  }

  /**
   * This guard runs before the JWT guard, so `req.user` is not set yet. The
   * bearer token is verified here as `JwtStrategy` does, and a valid one gives
   * its user a bucket of their own. Anything else, an invalid or expired token
   * included, gives the IP, so a forged token cannot mint a new bucket.
   */
  protected async getTracker(req: RequestWithAuthorization): Promise<string> {
    const token = /^Bearer (\S+)$/i.exec(req.headers?.authorization ?? '')?.[1];
    const sub = token ? await this.verifiedSub(token) : undefined;
    return sub ? `user:${sub}` : req.ip;
  }

  private async verifiedSub(token: string): Promise<string | undefined> {
    const key = createHash('sha256').update(token).digest('hex');
    const known = this.verified.get(key);
    if (known) {
      if (known.exp * 1000 > Date.now()) {
        return known.sub;
      }
      this.verified.delete(key);
    }
    try {
      const decoded = this.jwt.decode<{ header?: { kid?: string } } | null>(
        token,
        { complete: true },
      );
      const kid = decoded?.header?.kid;
      // Only ids from a real fetch: this guard runs on public routes too, so a
      // forged id must not become a request to Auth0
      if (!kid || !this.jwksService.isKnownKey(kid)) {
        return undefined;
      }
      const payload = await this.jwt.verifyAsync<{
        sub?: unknown;
        exp?: unknown;
      }>(token, {
        secret: await this.jwksService.getSigningKey(kid),
        algorithms: ['RS256'],
        issuer: this.issuer,
        audience: this.audience,
      });
      if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') {
        return undefined;
      }
      if (this.verified.size >= VERIFIED_TOKENS_MAX) {
        // The oldest entry: a Map iterates in insertion order
        this.verified.delete(this.verified.keys().next().value as string);
      }
      this.verified.set(key, { sub: payload.sub, exp: payload.exp });
      return payload.sub;
    } catch {
      // A bad token or an unreachable JWKS: the IP bucket, never a refusal
      return undefined;
    }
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
