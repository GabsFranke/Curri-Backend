import { isIP } from 'net';
import type { Request } from 'express';
import { LoggerService } from '../../../logger/logger.service';
import type { SearchClient } from '../../interfaces/job-provider.interface';
import {
  firstHeader,
  isTrustedSsrRequest,
  JOBS_CLIENT_IP_HEADER,
  JOBS_CLIENT_UA_HEADER,
  JOBS_SSR_KEY_HEADER,
  type TrackerRequest,
} from '../../public/public-throttle.util';

/** Longest User-Agent passed on; longer ones are cut. */
const MAX_USER_AGENT_LENGTH = 512;

/**
 * Shortest gap between two warns of {@link boardSearchClientOf} about
 * forwarded headers it could not trust.
 */
export const UNTRUSTED_FORWARD_WARN_INTERVAL_MS = 60_000;

const logger = new LoggerService('SearchClient');

/** Epoch ms of the last warn about untrusted forwarded headers. */
let untrustedForwardWarnedAt = Number.NEGATIVE_INFINITY;

/**
 * IPv4 ranges that are not a visitor's public address: private (10/8,
 * 172.16/12, 192.168/16), loopback (127/8), link-local (169.254/16), CGNAT
 * (100.64/10) and "this network" (0/8), as [first octets prefix, bits].
 */
const NON_PUBLIC_V4: ReadonlyArray<[number, number]> = [
  [0x0a000000, 8],
  [0xac100000, 12],
  [0xc0a80000, 16],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0x64400000, 10],
  [0x00000000, 8],
];

/**
 * The end user a search is made for, from the HTTP request that starts it:
 * `req.ip` (an IPv4-mapped IPv6 address read as IPv4) and the
 * `User-Agent` header; undefined when either is missing, or when the IP is
 * not a public address (private, loopback, link-local, CGNAT) unless
 * `JOBS_ALLOW_PRIVATE_CLIENT_IP=true` (local development and smoke tests).
 * It is passed in memory to the providers that need it (Careerjet, which
 * is then skipped without it) and is never stored or logged.
 *
 * Behind a reverse proxy (Cloud Run) `req.ip` is the proxy's address
 * unless Express `trust proxy` is set to the proxy hops: production needs
 * it, or every search reads as coming from a private address.
 *
 * @param env - Defaults to `process.env`; injectable for tests.
 */
export function searchClientOf(
  req: Pick<Request, 'ip' | 'headers'>,
  env: NodeJS.ProcessEnv = process.env,
): SearchClient | undefined {
  // An IPv4 address on a dual-stack socket reads "::ffff:203.0.113.7".
  const ip = (typeof req.ip === 'string' ? req.ip.trim() : '').replace(
    /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i,
    '$1',
  );
  const header: unknown = req.headers?.['user-agent'];
  const userAgent = typeof header === 'string' ? header.trim() : '';
  if (!ip || !userAgent) {
    return undefined;
  }
  if (!isPublicAddress(ip) && env.JOBS_ALLOW_PRIVATE_CLIENT_IP !== 'true') {
    return undefined;
  }
  return { ip, userAgent: userAgent.slice(0, MAX_USER_AGENT_LENGTH) };
}

/**
 * The end user of a public board request: on a trusted SSR request
 * ({@link isTrustedSsrRequest}) the visitor's IP and User-Agent the
 * Next.js server forwards (`x-curri-client-ip`, `x-curri-client-ua`),
 * under the same rules as {@link searchClientOf}. A request that carries
 * either forwarded header without the key (`JOBS_SSR_SHARED_KEY` unset
 * here, or different from the SSR server's) has no end user: the
 * forwarded visitor cannot be trusted, and the request's own address may
 * be the SSR server's rather than the visitor's, so the job sites that
 * need the end user (Careerjet) are skipped. That is one warn at most
 * every {@link UNTRUSTED_FORWARD_WARN_INTERVAL_MS}, without the header
 * values. Any other request is {@link searchClientOf} of the request
 * itself, so headers from the open internet are never trusted. Never
 * stored or logged.
 *
 * @param env - Defaults to `process.env`; injectable for tests. Every
 *   setting is read from it: the SSR key of the trust check and of the
 *   warn's reason, and `JOBS_ALLOW_PRIVATE_CLIENT_IP`.
 * @param now - Epoch ms of the request, for the warn interval; injectable
 *   for tests.
 */
export function boardSearchClientOf(
  req: TrackerRequest,
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
): SearchClient | undefined {
  if (!isTrustedSsrRequest(req, env)) {
    if (
      firstHeader(req, JOBS_CLIENT_IP_HEADER) === undefined &&
      firstHeader(req, JOBS_CLIENT_UA_HEADER) === undefined
    ) {
      return searchClientOf({ ip: req.ip, headers: req.headers ?? {} }, env);
    }
    if (now - untrustedForwardWarnedAt >= UNTRUSTED_FORWARD_WARN_INTERVAL_MS) {
      untrustedForwardWarnedAt = now;
      const why = env.JOBS_SSR_SHARED_KEY
        ? `its ${JOBS_SSR_KEY_HEADER} header is missing or differs from JOBS_SSR_SHARED_KEY`
        : 'JOBS_SSR_SHARED_KEY is not set';
      logger.warn(
        `Public board request with forwarded visitor headers but no valid SSR key (${why}): its search has no end user, so Careerjet is skipped (logged at most once a minute)`,
      );
    }
    return undefined;
  }
  return searchClientOf(
    {
      ip: firstHeader(req, JOBS_CLIENT_IP_HEADER),
      headers: { 'user-agent': firstHeader(req, JOBS_CLIENT_UA_HEADER) },
    },
    env,
  );
}

/**
 * Whether `ip` is a public address: a valid IPv4 outside
 * {@link NON_PUBLIC_V4}, or a valid IPv6 that is not unspecified,
 * loopback, unique local (fc00::/7) or link-local (fe80::/10).
 */
export function isPublicAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const value = ip
      .split('.')
      .reduce((total, octet) => total * 256 + Number(octet), 0);
    return !NON_PUBLIC_V4.some(
      ([prefix, bits]) =>
        Math.floor(value / 2 ** (32 - bits)) ===
        Math.floor(prefix / 2 ** (32 - bits)),
    );
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    return !(
      lower === '::' ||
      lower === '::1' ||
      /^f[cd]/.test(lower) ||
      /^fe[89ab]/.test(lower)
    );
  }
  return false;
}
