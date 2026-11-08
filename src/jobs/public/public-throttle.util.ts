import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { ExecutionContext } from '@nestjs/common';
import type { Throttle } from '@nestjs/throttler';

/** Header carrying the shared secret of the Next.js SSR server. */
export const JOBS_SSR_KEY_HEADER = 'x-curri-ssr-key';

/** Header in which the SSR server forwards the end user's IP. */
export const JOBS_CLIENT_IP_HEADER = 'x-curri-client-ip';

/**
 * Header in which the SSR server forwards the end user's User-Agent (cut
 * to 512 characters), for the job sites that need the end user.
 */
export const JOBS_CLIENT_UA_HEADER = 'x-curri-client-ua';

/** The request fields {@link publicJobsTracker} reads. */
export interface TrackerRequest {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}

/**
 * Rate-limit identity for the public jobs routes (critic fix C5).
 *
 * Server-side rendering sends every visitor's request from the one Next.js
 * server, which would otherwise put all of them in a single bucket. When the
 * `x-curri-ssr-key` header equals `JOBS_SSR_SHARED_KEY` (non-empty, compared
 * in constant time), the request is trusted to come from that server and the
 * IP in `x-curri-client-ip` is used. In every other case, including a missing
 * or wrong key and a client IP header that is not an IP address, the tracker
 * is `req.ip`, so headers from the open internet cannot pick a bucket.
 */
export function publicJobsTracker(req: TrackerRequest): string {
  const fallback = req.ip ?? '';
  if (!isTrustedSsrRequest(req)) {
    return fallback;
  }
  const clientIp = firstHeader(req, JOBS_CLIENT_IP_HEADER)?.trim();
  return clientIp && isIP(clientIp) !== 0 ? clientIp : fallback;
}

/**
 * Whether a request comes from the Next.js SSR server: its
 * `x-curri-ssr-key` header equals `JOBS_SSR_SHARED_KEY` (non-empty,
 * compared in constant time). Only then may the request speak for the end
 * user through the forwarded headers.
 *
 * @param env - Defaults to `process.env`; injectable for tests.
 */
export function isTrustedSsrRequest(
  req: TrackerRequest,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expectedKey = env.JOBS_SSR_SHARED_KEY;
  if (!expectedKey) {
    return false;
  }
  const providedKey = firstHeader(req, JOBS_SSR_KEY_HEADER);
  return !!providedKey && constantTimeEquals(providedKey, expectedKey);
}

/** Requests per minute per tracked client on each public jobs route. */
export const PUBLIC_JOBS_RATE_LIMIT = 60;

/**
 * The `@Throttle` options of every public jobs controller: the `long`
 * throttler lowered to {@link PUBLIC_JOBS_RATE_LIMIT} a minute, and every
 * throttler (the global `short` and `medium` limits keep their values)
 * tracking clients with {@link publicJobsTracker}. Nest counts per route,
 * so each route has its own limit.
 */
export const PUBLIC_JOBS_THROTTLE: Parameters<typeof Throttle>[0] = {
  short: { getTracker: publicJobsTracker },
  medium: { getTracker: publicJobsTracker },
  long: {
    limit: PUBLIC_JOBS_RATE_LIMIT,
    ttl: 60_000,
    getTracker: publicJobsTracker,
  },
};

/**
 * Requests per minute per tracked client on a job's detail read when the
 * SSR server forwards it. A search engine reads many job pages from one
 * address, and a throttled read renders the page noindex, which drops an
 * indexed job; a stored posting is a cheap read. The global `short` and
 * `medium` limits (30 a second, 100 in 10 seconds) still apply.
 */
export const PUBLIC_JOB_DETAIL_SSR_RATE_LIMIT = 600;

/**
 * The `@Throttle` options of the public job detail route: as
 * {@link PUBLIC_JOBS_THROTTLE}, with the `long` limit raised to
 * {@link PUBLIC_JOB_DETAIL_SSR_RATE_LIMIT} for the SSR server.
 */
export const PUBLIC_JOB_DETAIL_THROTTLE: Parameters<typeof Throttle>[0] = {
  ...PUBLIC_JOBS_THROTTLE,
  long: {
    limit: (context: ExecutionContext) =>
      isTrustedSsrRequest(context.switchToHttp().getRequest<TrackerRequest>())
        ? PUBLIC_JOB_DETAIL_SSR_RATE_LIMIT
        : PUBLIC_JOBS_RATE_LIMIT,
    ttl: 60_000,
    getTracker: publicJobsTracker,
  },
};

/** The first value of a request header. */
export function firstHeader(
  req: TrackerRequest,
  name: string,
): string | undefined {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Equal-length digests keep the comparison time independent of the input. */
function constantTimeEquals(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}
