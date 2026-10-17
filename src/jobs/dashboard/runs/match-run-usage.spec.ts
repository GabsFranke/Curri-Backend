import { keepsFreeMatchClaim, readUsages } from './match-run-usage';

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

describe('keepsFreeMatchClaim', () => {
  it.each([
    [
      'a free run that scored a job',
      { free: true, scored: 1, usage: [] },
      true,
    ],
    [
      'a free run that used tokens',
      { free: true, scored: 0, usage: [USAGE] },
      true,
    ],
    [
      'a free run that used nothing',
      { free: true, scored: 0, usage: [] },
      false,
    ],
    [
      'a free run with only malformed usage',
      { free: true, scored: 0, usage: [{ model: 'x' }] },
      false,
    ],
    ['a paid run', { free: false, scored: 3, usage: [USAGE] }, false],
  ])('%s: %s', (_label, run, kept) => {
    expect(keepsFreeMatchClaim(run)).toBe(kept);
  });
});
