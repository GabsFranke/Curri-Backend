import {
  JOBS_CLIENT_IP_HEADER,
  JOBS_CLIENT_UA_HEADER,
  JOBS_SSR_KEY_HEADER,
} from '../../public/public-throttle.util';
import {
  boardSearchClientOf,
  isPublicAddress,
  searchClientOf,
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

  afterEach(() => {
    delete process.env.JOBS_SSR_SHARED_KEY;
  });

  it('reads the forwarded IP and User-Agent of a trusted SSR request', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(boardSearchClientOf(ssr(), {})).toEqual({
      ip: '198.51.100.9',
      userAgent: 'Mozilla/5.0 (visitor)',
    });
  });

  it('cuts a forwarded User-Agent to 512 characters', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_UA_HEADER]: 'x'.repeat(600) }), {})
        ?.userAgent,
    ).toHaveLength(512);
  });

  it.each([
    ['no key configured', undefined, KEY],
    ['a wrong key', KEY, 'nope'],
  ])(
    'ignores the forwarded headers with %s and reads the request itself',
    (_label, configured, sent) => {
      if (configured !== undefined) {
        process.env.JOBS_SSR_SHARED_KEY = configured;
      }
      const request = {
        ip: '203.0.113.7',
        headers: { ...ssr().headers, [JOBS_SSR_KEY_HEADER]: sent },
      };

      expect(boardSearchClientOf(request, {})).toEqual({
        ip: '203.0.113.7',
        userAgent: 'node',
      });
    },
  );

  it('has no end user when the forwarded IP is not public, or a forwarded header is missing', () => {
    process.env.JOBS_SSR_SHARED_KEY = KEY;

    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_IP_HEADER]: '192.168.1.4' }), {}),
    ).toBeUndefined();
    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_UA_HEADER]: ' ' }), {}),
    ).toBeUndefined();
    expect(
      boardSearchClientOf(ssr({ [JOBS_CLIENT_IP_HEADER]: 'not an ip' }), {}),
    ).toBeUndefined();
  });
});
