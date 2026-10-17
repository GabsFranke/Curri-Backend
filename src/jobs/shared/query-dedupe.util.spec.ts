import { dedupeSearchQueries, queryKey } from './query-dedupe.util';

describe('queryKey', () => {
  it('collapses whitespace, trims and lowercases', () => {
    expect(queryKey('  React \t  Developer\n')).toBe('react developer');
  });
});

describe('dedupeSearchQueries', () => {
  it('keeps the first of case and whitespace repeats, cleaned', () => {
    expect(
      dedupeSearchQueries([
        'React  Developer',
        'react developer',
        ' vue dev ',
        'VUE   DEV',
      ]),
    ).toEqual(['React Developer', 'vue dev']);
  });

  it('drops blank queries', () => {
    expect(dedupeSearchQueries(['', '   ', 'go'])).toEqual(['go']);
  });
});
