/** Shortest `JOBS_SSR_SHARED_KEY` the bootstrap check accepts. */
export const JOBS_SSR_KEY_MIN_LENGTH = 32;

/**
 * Settings the web service needs in production whose absence fails
 * silently, one message each, for `main.ts` to log as errors at bootstrap
 * (the app starts anyway). Empty unless `NODE_ENV` is `production`. A
 * message names the variable and never carries the SSR key.
 *
 * - `TRUST_PROXY_HOPS` unset, blank or 0: Express trusts no proxy
 *   (`trustProxyHops`; 0 hops trusts none either), so behind Cloud Run
 *   `req.ip` is the proxy's address, not the visitor's: requests straight
 *   from browsers share one rate-limit bucket, and their searches have no
 *   end user (Careerjet is skipped).
 * - `JOBS_SSR_SHARED_KEY` unset or empty: no request is trusted as the
 *   Next.js SSR server's (`isTrustedSsrRequest`), so server-rendered
 *   public pages share one rate-limit bucket and their board searches
 *   have no end user.
 * - `JOBS_SSR_SHARED_KEY` shorter than {@link JOBS_SSR_KEY_MIN_LENGTH}
 *   characters: easier to guess, and whoever holds it picks the rate-limit
 *   bucket of public jobs requests and the end user of board searches.
 */
export function productionConfigErrors(env: NodeJS.ProcessEnv): string[] {
  if (env.NODE_ENV !== 'production') {
    return [];
  }
  const errors: string[] = [];
  const hops = env.TRUST_PROXY_HOPS?.trim();
  if (!hops || /^0+$/.test(hops)) {
    errors.push(
      `TRUST_PROXY_HOPS ${hops ? 'is 0' : 'is not set'}: Express trusts no proxy, so req.ip is the proxy address, not the visitor address; requests straight from browsers share one rate-limit bucket and their searches have no end user (Careerjet skipped). Set it to the proxy hops in front of the app (1 on Cloud Run).`,
    );
  }
  const key = env.JOBS_SSR_SHARED_KEY;
  if (!key) {
    errors.push(
      'JOBS_SSR_SHARED_KEY is not set: no request is trusted as the Next.js SSR server, so server-rendered public pages share one rate-limit bucket and their board searches have no end user. Set the same key on the backend and the frontend.',
    );
  } else if (key.length < JOBS_SSR_KEY_MIN_LENGTH) {
    errors.push(
      `JOBS_SSR_SHARED_KEY is shorter than ${JOBS_SSR_KEY_MIN_LENGTH} characters: use a random key of at least ${JOBS_SSR_KEY_MIN_LENGTH}, the same on the backend and the frontend.`,
    );
  }
  return errors;
}
