import { tokenize } from './text-similarity.util';

describe('tokenize', () => {
  it('lowercases and splits on any non-alphanumeric run', () => {
    expect(tokenize('Senior-Software/ENGINEER, Payments')).toEqual([
      'senior',
      'software',
      'engineer',
      'payments',
    ]);
  });

  it('drops stop words', () => {
    expect(
      tokenize('The Platform Team will work with our Company on Payments'),
    ).toEqual(['platform', 'payments']);
  });

  it('drops tokens shorter than four characters and keeps four', () => {
    // "eng" (3) is below the minimum; "data" (4) is exactly at it.
    expect(tokenize('eng data')).toEqual(['data']);
  });

  it('keeps short domain and role acronyms such as AI, ML, QA and UX', () => {
    expect(tokenize('AI')).toEqual(['ai']);
    expect(tokenize('AI/ML Platform')).toEqual(['ai', 'ml', 'platform']);
    expect(tokenize('QA')).toEqual(['qa']);
    expect(tokenize('UX Research')).toEqual(['ux', 'research']);
    expect(tokenize('B2B SaaS')).toEqual(['b2b', 'saas']);
  });

  it('still drops short words that are not allowlisted acronyms', () => {
    expect(tokenize('big eng api')).toEqual([]);
  });

  it('drops purely numeric tokens but keeps alphanumeric ones', () => {
    expect(tokenize('2024 10000 web3 fintech')).toEqual(['web3', 'fintech']);
  });

  it.each([null, undefined, '', '   ', '!!!'])(
    'returns [] for empty input %p',
    (input) => {
      expect(tokenize(input)).toEqual([]);
    },
  );
});
