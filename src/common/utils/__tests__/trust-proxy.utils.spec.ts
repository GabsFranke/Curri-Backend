import { trustProxyHops } from '../trust-proxy.utils';

describe('trustProxyHops', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['  ', undefined],
  ])('keeps Express as it is when TRUST_PROXY_HOPS is %p', (value, hops) => {
    expect(trustProxyHops(value)).toBe(hops);
  });

  it.each([
    ['0', 0],
    ['1', 1],
    [' 2 ', 2],
  ])('reads %p as %p hops', (value, hops) => {
    expect(trustProxyHops(value)).toBe(hops);
  });

  it.each(['-1', '1.5', 'true', 'one', '1e3'])(
    'refuses %p, which is not a whole number of hops',
    (value) => {
      expect(() => trustProxyHops(value)).toThrow('TRUST_PROXY_HOPS');
    },
  );
});
