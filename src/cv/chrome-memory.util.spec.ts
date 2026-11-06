import { parsePssMb, parseProcessGroup } from './chrome-memory.util';

describe('parsePssMb', () => {
  const smapsRollup = [
    '55d1c0a00000-7ffd8f5ff000 ---p 00000000 00:00 0                          [rollup]',
    'Rss:              123456 kB',
    'Pss:               20480 kB',
    'Pss_Anon:          10240 kB',
    'Shared_Clean:       5000 kB',
  ].join('\n');

  it('reads the Pss line in MB, not Pss_Anon or Rss', () => {
    expect(parsePssMb(smapsRollup)).toBe(20);
  });

  it('is 0 when there is no Pss line', () => {
    expect(parsePssMb('Rss: 100 kB\nPss_Anon: 50 kB')).toBe(0);
    expect(parsePssMb('')).toBe(0);
  });
});

describe('parseProcessGroup', () => {
  it('reads field 5 of a normal stat line', () => {
    const stat =
      '4242 (chrome) S 4000 4100 4100 0 -1 4194560 12345 0 0 0 10 5 0 0 20 0 14 0 987654 1000000 20000';
    expect(parseProcessGroup(stat)).toBe(4100);
  });

  it('reads it when the name holds spaces and parentheses', () => {
    const stat = '4242 (Chrome (renderer) x) S 4000 4100 4100 0 -1 0';
    expect(parseProcessGroup(stat)).toBe(4100);
  });

  it('is null for text that is not a stat line', () => {
    expect(parseProcessGroup('')).toBeNull();
    expect(parseProcessGroup('1 2 3 4 5')).toBeNull();
    expect(parseProcessGroup('4242 (chrome) S')).toBeNull();
  });
});
