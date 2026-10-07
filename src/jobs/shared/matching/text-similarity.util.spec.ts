import { tokenize, tokenOverlapScore } from './text-similarity.util';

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

describe('tokenOverlapScore', () => {
  it('returns 0 when either side is empty', () => {
    expect(tokenOverlapScore([], ['fintech'])).toBe(0);
    expect(tokenOverlapScore(['fintech'], [])).toBe(0);
    expect(tokenOverlapScore([], [])).toBe(0);
  });

  it('scores 100 when every required token is covered', () => {
    expect(
      tokenOverlapScore(['fintech', 'payments'], ['payments', 'fintech', 'x']),
    ).toBe(100);
  });

  it('scores 0 when nothing is covered', () => {
    expect(tokenOverlapScore(['aerospace'], ['fintech', 'payments'])).toBe(0);
  });

  it('scores the covered fraction of the required tokens, rounded', () => {
    expect(
      tokenOverlapScore(['fintech', 'payments', 'lending'], ['fintech']),
    ).toBe(33);
    expect(tokenOverlapScore(['fintech', 'payments'], ['fintech'])).toBe(50);
  });

  it('is asymmetric: extra candidate tokens do not lower the score', () => {
    expect(
      tokenOverlapScore(
        ['fintech'],
        ['fintech', 'healthcare', 'gaming', 'logistics'],
      ),
    ).toBe(100);
  });

  it('matches by prefix in either direction', () => {
    expect(tokenOverlapScore(['engineering'], ['engineer'])).toBe(100);
    expect(tokenOverlapScore(['design'], ['designer'])).toBe(100);
  });

  it('does not prefix-match below MIN_TOKEN_LENGTH (3 characters)', () => {
    expect(tokenOverlapScore(['eng'], ['engineer'])).toBe(0);
    expect(tokenOverlapScore(['engineer'], ['eng'])).toBe(0);
  });

  it('prefix-matches at MIN_TOKEN_LENGTH (4 characters)', () => {
    expect(tokenOverlapScore(['engi'], ['engineer'])).toBe(100);
    expect(tokenOverlapScore(['engineer'], ['engi'])).toBe(100);
  });

  it('matches a short acronym exactly, never by prefix', () => {
    expect(tokenOverlapScore(['ai'], ['ai', 'platform'])).toBe(100);
    expect(tokenOverlapScore(['ai'], ['aid', 'airline'])).toBe(0);
  });

  it('does not match tokens that only share a middle substring', () => {
    expect(tokenOverlapScore(['ineer'], ['engineer'])).toBe(0);
  });

  it('is case-insensitive when fed through tokenize', () => {
    expect(
      tokenOverlapScore(tokenize('FinTech'), tokenize('FINTECH payments')),
    ).toBe(100);
    expect(
      tokenOverlapScore(tokenize('Engineering'), tokenize('Senior ENGINEER')),
    ).toBe(100);
  });
});
