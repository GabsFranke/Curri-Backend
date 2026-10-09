import type { Request } from 'express';
import type { SearchClient } from '../../interfaces/job-provider.interface';

/** Longest User-Agent passed on; longer ones are cut. */
const MAX_USER_AGENT_LENGTH = 512;

/**
 * The end user a search is made for, from the HTTP request that starts it:
 * `req.ip` (an IPv4-mapped IPv6 address read as IPv4) and the
 * `User-Agent` header; undefined when either is missing.
 * It is passed in memory to the providers that need it (Careerjet) and is
 * never stored or logged.
 *
 * Behind a reverse proxy `req.ip` is the proxy's address unless Express
 * `trust proxy` is set (an open item of the deployment): set it to the
 * proxy hops so `req.ip` is the visitor's.
 */
export function searchClientOf(
  req: Pick<Request, 'ip' | 'headers'>,
): SearchClient | undefined {
  // An IPv4 address on a dual-stack socket reads "::ffff:203.0.113.7".
  const ip = (typeof req.ip === 'string' ? req.ip.trim() : '').replace(
    /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i,
    '$1',
  );
  const header: unknown = req.headers?.['user-agent'];
  const userAgent = typeof header === 'string' ? header.trim() : '';
  return ip && userAgent
    ? { ip, userAgent: userAgent.slice(0, MAX_USER_AGENT_LENGTH) }
    : undefined;
}
