import {
  isTrustedSsrRequest,
  JOBS_CLIENT_IP_HEADER,
  JOBS_SSR_KEY_HEADER,
  PUBLIC_JOBS_RATE_LIMIT,
  PUBLIC_JOBS_THROTTLE,
  publicJobsTracker,
} from './public-throttle.util';

describe('publicJobsTracker', () => {
  const SERVER_IP = '10.1.2.3';
  const KEY = 'shared-ssr-key';

  afterEach(() => {
    delete process.env.JOBS_SSR_SHARED_KEY;
  });

  const req = (headers: Record<string, string | string[]> = {}) => ({
    ip: SERVER_IP,
    headers,
  });

  it('uses req.ip when JOBS_SSR_SHARED_KEY is not configured', () => {
    expect(
      publicJobsTracker(
        req({ [JOBS_SSR_KEY_HEADER]: '', [JOBS_CLIENT_IP_HEADER]: '1.2.3.4' }),
      ),
    ).toBe(SERVER_IP);
  });

  it('uses req.ip when the configured key is an empty string', () => {
    process.env.JOBS_SSR_SHARED_KEY = '';

    expect(
      publicJobsTracker(
        req({ [JOBS_SSR_KEY_HEADER]: '', [JOBS_CLIENT_IP_HEADER]: '1.2.3.4' }),
      ),
    ).toBe(SERVER_IP);
  });

  it('uses the forwarded client IP when the key matches', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      publicJobsTracker(
        req({
          [JOBS_SSR_KEY_HEADER]: KEY,
          [JOBS_CLIENT_IP_HEADER]: ' 1.2.3.4 ',
        }),
      ),
    ).toBe('1.2.3.4');
  });

  it('accepts an IPv6 client address', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      publicJobsTracker(
        req({
          [JOBS_SSR_KEY_HEADER]: KEY,
          [JOBS_CLIENT_IP_HEADER]: '2001:db8::1',
        }),
      ),
    ).toBe('2001:db8::1');
  });

  it.each([
    ['a missing key', {}],
    ['a wrong key', { [JOBS_SSR_KEY_HEADER]: 'nope' }],
    ['a key with a different length', { [JOBS_SSR_KEY_HEADER]: `${KEY}x` }],
  ])('ignores the client IP header with %s', (_label, keyHeader) => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      publicJobsTracker(
        req({ ...keyHeader, [JOBS_CLIENT_IP_HEADER]: '1.2.3.4' }),
      ),
    ).toBe(SERVER_IP);
  });

  it.each([
    ['missing', undefined],
    ['not an IP', 'evil-bucket'],
    ['a list', '1.2.3.4, 5.6.7.8'],
  ])('falls back to req.ip when the client IP is %s', (_label, clientIp) => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;
    const headers: Record<string, string> = { [JOBS_SSR_KEY_HEADER]: KEY };
    if (clientIp !== undefined) {
      headers[JOBS_CLIENT_IP_HEADER] = clientIp;
    }

    expect(publicJobsTracker(req(headers))).toBe(SERVER_IP);
  });

  it('reads the first value of a repeated header', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      publicJobsTracker(
        req({
          [JOBS_SSR_KEY_HEADER]: [KEY, 'other'],
          [JOBS_CLIENT_IP_HEADER]: ['1.2.3.4', '5.6.7.8'],
        }),
      ),
    ).toBe('1.2.3.4');
  });

  it('returns an empty string when the request has no IP or headers', () => {
    expect(publicJobsTracker({})).toBe('');
  });
});

describe('isTrustedSsrRequest', () => {
  const KEY = 'shared-ssr-key';

  afterEach(() => {
    delete process.env.JOBS_SSR_SHARED_KEY;
  });

  it('is true only when the SSR key header equals the configured key', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      isTrustedSsrRequest({ headers: { [JOBS_SSR_KEY_HEADER]: KEY } }),
    ).toBe(true);
    expect(
      isTrustedSsrRequest({ headers: { [JOBS_SSR_KEY_HEADER]: [KEY, 'x'] } }),
    ).toBe(true);
    expect(
      isTrustedSsrRequest({ headers: { [JOBS_SSR_KEY_HEADER]: 'nope' } }),
    ).toBe(false);
    expect(isTrustedSsrRequest({ headers: {} })).toBe(false);
    expect(isTrustedSsrRequest({})).toBe(false);
  });

  it('is false whatever the header when no key is configured', () => {
    expect(
      isTrustedSsrRequest({ headers: { [JOBS_SSR_KEY_HEADER]: '' } }),
    ).toBe(false);
    process.env.JOBS_SSR_SHARED_KEY = '';
    expect(
      isTrustedSsrRequest({ headers: { [JOBS_SSR_KEY_HEADER]: '' } }),
    ).toBe(false);
  });
});

describe('PUBLIC_JOBS_THROTTLE', () => {
  it('limits the long window to 60 a minute and tracks every throttler by the public tracker', () => {
    expect(PUBLIC_JOBS_RATE_LIMIT).toBe(60);
    expect(PUBLIC_JOBS_THROTTLE).toEqual({
      short: { getTracker: publicJobsTracker },
      medium: { getTracker: publicJobsTracker },
      long: { limit: 60, ttl: 60_000, getTracker: publicJobsTracker },
    });
  });
});
