import { freeScoresKept, isAutoScoreRun, readUsages } from './match-run-usage';

const USAGE = {
  model: 'quality-model',
  promptTokens: 1000,
  completionTokens: 100,
};

describe('readUsages', () => {
  it('keeps only well-formed entries', () => {
    expect(
      readUsages([
        USAGE,
        { model: 'x' },
        null,
        'text',
        { model: 'y', promptTokens: 1, completionTokens: 2, extra: true },
      ]),
    ).toEqual([USAGE, { model: 'y', promptTokens: 1, completionTokens: 2 }]);
    expect(readUsages({})).toEqual([]);
  });
});

describe('freeScoresKept', () => {
  it.each([
    [
      'a free run that scored every job',
      { free: true, scored: 5, total: 5 },
      5,
    ],
    ['a free run that scored some', { free: true, scored: 2, total: 5 }, 2],
    ['a free run that scored none', { free: true, scored: 0, total: 5 }, 0],
    ['a paid run', { free: false, scored: 3, total: 3 }, 0],
  ])('%s keeps %#', (_label, run, kept) => {
    expect(freeScoresKept(run)).toBe(kept);
  });
});

describe('isAutoScoreRun', () => {
  it.each([
    [{ kind: 'auto', searchRunId: 'search-1', filters: {} }, true],
    [{ kind: 'ids', postingIds: ['p-1'] }, false],
    [{ kind: 'card' }, false],
    [null, false],
    [['auto'], false],
    ['auto', false],
  ])('a free run with %j: %s', (selection, expected) => {
    expect(isAutoScoreRun({ free: true, selection })).toBe(expected);
  });

  it.each([
    [{ kind: 'auto', searchRunId: 'search-1', filters: {} }],
    [{ kind: 'ids', postingIds: ['p-1'] }],
    [null],
  ])('a paid run with %j: always', (selection) => {
    expect(isAutoScoreRun({ free: false, selection })).toBe(true);
  });
});
