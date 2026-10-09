import { searchClientOf } from './search-client.util';

describe('searchClientOf', () => {
  it('reads the IP and the User-Agent of the request', () => {
    expect(
      searchClientOf({
        ip: '203.0.113.7',
        headers: { 'user-agent': ' Mozilla/5.0 (test) ' },
      }),
    ).toEqual({ ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' });
  });

  it('reads an IPv4-mapped IPv6 address as IPv4 and keeps other IPv6 ones', () => {
    const headers = { 'user-agent': 'Mozilla/5.0' };

    expect(searchClientOf({ ip: '::ffff:203.0.113.7', headers })?.ip).toBe(
      '203.0.113.7',
    );
    expect(searchClientOf({ ip: '2001:db8::1', headers })?.ip).toBe(
      '2001:db8::1',
    );
  });

  it('caps a very long User-Agent', () => {
    const client = searchClientOf({
      ip: '203.0.113.7',
      headers: { 'user-agent': 'x'.repeat(2000) },
    });

    expect(client?.userAgent).toHaveLength(512);
  });

  it('is undefined without an IP or a User-Agent', () => {
    expect(
      searchClientOf({ ip: undefined, headers: { 'user-agent': 'Mozilla' } }),
    ).toBeUndefined();
    expect(searchClientOf({ ip: '203.0.113.7', headers: {} })).toBeUndefined();
    expect(
      searchClientOf({ ip: '203.0.113.7', headers: { 'user-agent': '  ' } }),
    ).toBeUndefined();
  });
});
