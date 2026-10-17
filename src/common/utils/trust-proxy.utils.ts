/**
 * Express `trust proxy` hops from `TRUST_PROXY_HOPS`: how many proxies in
 * front of the app may set `X-Forwarded-For`, so `req.ip` is the visitor's
 * address (Cloud Run: 1; 2 with a load balancer in front). Unset or blank
 * keeps Express's default (no proxy trusted).
 *
 * @throws Error when the value is not a whole number of hops
 */
export function trustProxyHops(value: string | undefined): number | undefined {
  const text = value?.trim() ?? '';
  if (text === '') {
    return undefined;
  }
  if (!/^\d+$/.test(text)) {
    throw new Error(
      `TRUST_PROXY_HOPS must be a whole number of proxy hops, not "${text}"`,
    );
  }
  return Number(text);
}
