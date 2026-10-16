import { usdConverter } from './usd-converter';

describe('usdConverter', () => {
  const toUsd = usdConverter(
    new Map([
      ['USD', 1],
      ['EUR', 1.17],
    ]),
  );

  it('converts an annual amount at the rate of its currency, rounded', () => {
    expect(toUsd(90_000, 'EUR')).toBe(105_300);
    expect(toUsd(90_000, ' eur ')).toBe(105_300);
  });

  it('returns a USD amount as it is, rounded', () => {
    expect(toUsd(99_999.6, 'USD')).toBe(100_000);
  });

  it('returns null without an amount, a currency or a rate', () => {
    expect(toUsd(null, 'EUR')).toBeNull();
    expect(toUsd(undefined, 'EUR')).toBeNull();
    expect(toUsd(Number.NaN, 'EUR')).toBeNull();
    expect(toUsd(1000, null)).toBeNull();
    expect(toUsd(1000, ' ')).toBeNull();
    expect(toUsd(1000, 'ZZZ')).toBeNull();
  });
});
