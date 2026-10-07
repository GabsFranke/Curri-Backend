import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/** Header carrying the shared secret of the Next.js SSR server. */
export const JOBS_SSR_KEY_HEADER = 'x-curri-ssr-key';

/** Header in which the SSR server forwards the end user's IP. */
export const JOBS_CLIENT_IP_HEADER = 'x-curri-client-ip';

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
  const expectedKey = process.env.JOBS_SSR_SHARED_KEY;
  if (!expectedKey) {
    return fallback;
  }

  const providedKey = firstHeader(req, JOBS_SSR_KEY_HEADER);
  if (!providedKey || !constantTimeEquals(providedKey, expectedKey)) {
    return fallback;
  }

  const clientIp = firstHeader(req, JOBS_CLIENT_IP_HEADER)?.trim();
  return clientIp && isIP(clientIp) !== 0 ? clientIp : fallback;
}

function firstHeader(req: TrackerRequest, name: string): string | undefined {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}

/** Equal-length digests keep the comparison time independent of the input. */
function constantTimeEquals(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}
