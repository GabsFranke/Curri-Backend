import { LoggerService } from '../../../logger/logger.service';
import {
  JOBS_CLIENT_IP_HEADER,
  JOBS_CLIENT_UA_HEADER,
  JOBS_SSR_KEY_HEADER,
} from '../../public/public-throttle.util';
import {
  boardSearchClientOf,
  isPublicAddress,
  searchClientOf,
  UNTRUSTED_FORWARD_WARN_INTERVAL_MS,
} from './search-client.util';

const headers = { 'user-agent': 'Mozilla/5.0' };

describe('searchClientOf', () => {
  it('reads the IP and the User-Agent of the request', () => {
    expect(
      searchClientOf(
        {
          ip: '203.0.113.7',
          headers: { 'user-agent': ' Mozilla/5.0 (test) ' },
        },
        {},
      ),
    ).toEqual({ ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' });
  });

  it('reads an IPv4-mapped IPv6 address as IPv4 and keeps other IPv6 ones', () => {
    expect(searchClientOf({ ip: '::ffff:203.0.113.7', headers }, {})?.ip).toBe(
      '203.0.113.7',
    );
    expect(searchClientOf({ ip: '2001:db8::1', headers }, {})?.ip).toBe(
      '2001:db8::1',
    );
  });

  it('caps a very long User-Agent', () => {
    const client = searchClientOf(
      { ip: '203.0.113.7', headers: { 'user-agent': 'x'.repeat(2000) } },
      {},
    );

    expect(client?.userAgent).toHaveLength(512);
  });

  it('is undefined without an IP or a User-Agent', () => {
    expect(
      searchClientOf(
        { ip: undefined, headers: { 'user-agent': 'Mozilla' } },
        {},
      ),
    ).toBeUndefined();
    expect(
      searchClientOf({ ip: '203.0.113.7', headers: {} }, {}),
    ).toBeUndefined();
    expect(
      searchClientOf(
        { ip: '203.0.113.7', headers: { 'user-agent': '  ' } },
        {},
      ),
    ).toBeUndefined();
  });

  it.each([
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '127.0.0.1',
    '::ffff:127.0.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.254',
    '::1',
    'fd00::1',
    'fe80::1',
  ])(
    'is undefined for the non-public address %s (a proxy without trust proxy)',
    (ip) => {
      expect(searchClientOf({ ip, headers }, {})).toBeUndefined();
    },
  );

  it('passes a non-public address on with JOBS_ALLOW_PRIVATE_CLIENT_IP=true', () => {
    expect(
      searchClientOf(
        { ip: '::ffff:127.0.0.1', headers },
        { JOBS_ALLOW_PRIVATE_CLIENT_IP: 'true' },
      ),
    ).toEqual({ ip: '127.0.0.1', userAgent: 'Mozilla/5.0' });
    expect(
      searchClientOf(
        { ip: '10.0.0.5', headers },
        { JOBS_ALLOW_PRIVATE_CLIENT_IP: '1' },
      ),
    ).toBeUndefined();
  });
});

describe('isPublicAddress', () => {
  it.each([
    ['203.0.113.7', true],
    ['179.238.41.60', true],
    ['172.32.0.1', true],
    ['100.128.0.1', true],
    ['8.8.8.8', true],
    ['2001:db8::1', true],
    ['10.0.0.1', false],
    ['0.0.0.0', false],
    ['::', false],
    ['not an ip', false],
  ])('%s is public: %p', (ip, expected) => {
    expect(isPublicAddress(ip)).toBe(expected);
  });
});

describe('boardSearchClientOf', () => {
  const KEY = 'shared-ssr-key';
  /** The settings of a backend whose SSR key is {@link KEY}. */
  const ENV = { JOBS_SSR_SHARED_KEY: KEY };
  /** The Next.js server calling for a visitor. */
  const ssr = (extra: Record<string, string> = {}) => ({
    ip: '10.1.2.3',
    headers: {
      'user-agent': 'node',
      [JOBS_SSR_KEY_HEADER]: KEY,
      [JOBS_CLIENT_IP_HEADER]: '198.51.100.9',
      [JOBS_CLIENT_UA_HEADER]: ' Mozilla/5.0 (visitor) ',
      ...extra,
    },
  });

  const warn = jest
    .spyOn(LoggerService.prototype, 'warn')
    .mockImplementation(() => undefined);
  /**
   * Request times for the warn interval, each 10 minutes after the last
   * and later than any real clock read of the run, so every test that
   * passes one starts with the warn free.
   */
  let clock = Date.now() + 24 * 60 * 60_000;
  const later = () => (clock += 10 * 60_000);

  afterEach(() => {
    delete process.env.JOBS_SSR_SHARED_KEY;
  });

  afterAll(() => {
    warn.mockRestore();
  });

  it('reads the forwarded IP and User-Agent of a trusted SSR request', () => {
    expect(boardSearchClientOf(ssr(), ENV)).toEqual({
      ip: '198.51.100.9',
      userAgent: 'Mozilla/5.0 (visitor)',
    });
  });

  it('cuts a forwarded User-Agent to 512 characters', () => {
    expect(
      boardSearchClientOf(
        ssr({ [JOBS_CLIENT_UA_HEADER]: 'x'.repeat(600) }),
        ENV,
      )?.userAgent,
    ).toHaveLength(512);
  });

  it.each([
    ['no key configured', undefined, KEY, 'JOBS_SSR_SHARED_KEY is not set'],
    [
      'a wrong key',
      KEY,
      'nope',
      'its x-curri-ssr-key header is missing or differs from JOBS_SSR_SHARED_KEY',
    ],
  ])(
    'has no end user when the forwarded headers come with %s, and warns why',
    (_label, configured, sent, why) => {
      const env =
        configured === undefined ? {} : { JOBS_SSR_SHARED_KEY: configured };
      const request = {
        ip: '203.0.113.7',
        headers: { ...ssr().headers, [JOBS_SSR_KEY_HEADER]: sent },
      };

      expect(boardSearchClientOf(request, env, later())).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        `Public board request with forwarded visitor headers but no valid SSR key (${why}): its search has no end user, so Careerjet is skipped (logged at most once a minute)`,
      );
    },
  );

  it('has no end user when either forwarded header comes without the key', () => {
    const ua = { 'user-agent': 'node' };

    for (const headers of [
      { ...ua, [JOBS_CLIENT_IP_HEADER]: '198.51.100.9' },
      { ...ua, [JOBS_CLIENT_UA_HEADER]: 'Mozilla/5.0 (visitor)' },
      { ...ua, [JOBS_CLIENT_IP_HEADER]: '' },
    ]) {
      expect(
        boardSearchClientOf({ ip: '203.0.113.7', headers }, ENV, later()),
      ).toBeUndefined();
    }
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('warns at most once a minute, and never with the header values', () => {
    const request = { ip: '203.0.113.7', headers: ssr().headers };
    const first = later();

    boardSearchClientOf(request, {}, first);
    boardSearchClientOf(request, {}, first + 1_000);
    boardSearchClientOf(
      request,
      {},
      first + UNTRUSTED_FORWARD_WARN_INTERVAL_MS - 1,
    );
    expect(warn).toHaveBeenCalledTimes(1);

    boardSearchClientOf(
      request,
      {},
      first + UNTRUSTED_FORWARD_WARN_INTERVAL_MS,
    );
    expect(warn).toHaveBeenCalledTimes(2);

    const logged = warn.mock.calls.map(([message]) => String(message)).join();
    for (const value of [KEY, '198.51.100.9', 'Mozilla', '10.1.2.3', 'node']) {
      expect(logged).not.toContain(value);
    }
  });

  it.each([
    ['no key header', {}],
    ['a wrong key', { [JOBS_SSR_KEY_HEADER]: 'nope' }],
  ])(
    'reads the request itself when nothing is forwarded, with %s',
    (_label, key: Record<string, string>) => {
      const request = {
        ip: '203.0.113.7',
        headers: { 'user-agent': 'Mozilla/5.0 (browser)', ...key },
      };

      expect(boardSearchClientOf(request, ENV, later())).toEqual({
        ip: '203.0.113.7',
        userAgent: 'Mozilla/5.0 (browser)',
      });
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('has no end user when the forwarded IP is not public, or a forwarded header is missing', () => {
    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_IP_HEADER]: '192.168.1.4' }), ENV),
    ).toBeUndefined();
    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_UA_HEADER]: ' ' }), ENV),
    ).toBeUndefined();
    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_IP_HEADER]: 'not an ip' }), ENV),
    ).toBeUndefined();
  });

  it('reads the SSR key from the env it is passed, for the trust check and the warn, never from process.env', () => {
    process.env.JOBS_SSR_SHARED_KEY = 'the-process-key';

    expect(boardSearchClientOf(ssr(), ENV)).toEqual({
      ip: '198.51.100.9',
      userAgent: 'Mozilla/5.0 (visitor)',
    });

    process.env.JOBS_SSR_SHARED_KEY = KEY;
    expect(boardSearchClientOf(ssr(), {}, later())).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('(JOBS_SSR_SHARED_KEY is not set)'),
    );
  });
});
