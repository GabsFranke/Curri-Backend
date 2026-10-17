import {
  MAX_LISTING_DESCRIPTION_LENGTH,
  SALARY_PERIOD_MULTIPLIERS,
  annualizeSalary,
  capDescription,
  firstKnownLabel,
  mostJuniorLevel,
  newestDate,
  normalizeLabel,
  numberArray,
  numericJobId,
  remoteLocationText,
  storableCut,
  storableText,
  stringArray,
  stringOr,
  wellFormedText,
} from './listing-normalizers';

describe('listing normalizers', () => {
  it('normalizes labels to lowercase letters without accents', () => {
    expect(normalizeLabel('Full-Time')).toBe('fulltime');
    expect(normalizeLabel('Prácticas')).toBe('practicas');
    expect(normalizeLabel(' Entry-Level ')).toBe('entrylevel');
    expect(normalizeLabel(3)).toBe('');
  });

  it('maps the first known label of a list or a single label', () => {
    const types = { fulltime: 'FULLTIME', contract: 'CONTRACTOR' };

    expect(firstKnownLabel(['Temporary', 'Contract', 'Full-Time'], types)).toBe(
      'CONTRACTOR',
    );
    expect(firstKnownLabel('Full Time', types)).toBe('FULLTIME');
    expect(firstKnownLabel(['Volunteer'], types)).toBeUndefined();
    expect(firstKnownLabel(null, types)).toBeUndefined();
  });

  it('picks the most junior known level', () => {
    const levels = {
      entrylevel: 'entry',
      senior: 'senior',
      director: 'director',
    } as const;

    expect(mostJuniorLevel(['Senior', 'Entry-Level'], levels)).toBe('entry');
    expect(mostJuniorLevel(['Director', 'Wizard'], levels)).toBe('director');
    expect(mostJuniorLevel(['Wizard'], levels)).toBeUndefined();
    expect(mostJuniorLevel([], levels)).toBeUndefined();
  });

  it.each([
    ['yearly', 1, 'year'],
    ['Monthly', 12, 'month'],
    ['WEEK', 52, 'week'],
    ['d', 260, 'day'],
    ['hourly', 2080, 'hour'],
  ])(
    'annualizes a %s salary and reports it as posted per %s',
    (period, multiplier, posted) => {
      const table = { yearly: 1, monthly: 12, week: 52, d: 260, hourly: 2080 };

      expect(annualizeSalary(25, 30.5, period, table)).toEqual({
        min: Math.round(25 * multiplier),
        max: Math.round(30.5 * multiplier),
        period: posted,
      });
    },
  );

  it('uses the shared multipliers of every period', () => {
    expect(SALARY_PERIOD_MULTIPLIERS).toEqual({
      hour: 2080,
      day: 260,
      week: 52,
      month: 12,
      year: 1,
    });
  });

  it('drops amounts of an unknown period and non-numbers', () => {
    const table = { yearly: 1 };

    expect(annualizeSalary(1000, 2000, 'per project', table)).toEqual({
      min: undefined,
      max: undefined,
    });
    expect(annualizeSalary('5000', 9000, 'yearly', table)).toEqual({
      min: undefined,
      max: 9000,
      period: 'year',
    });
    expect(annualizeSalary(Number.NaN, null, 'yearly', table)).toEqual({
      min: undefined,
      max: undefined,
    });
  });

  it.each([
    ['worldwide', [], [], 'Remote, worldwide'],
    ['unknown', [], [], 'Remote'],
    ['restricted', [], [], 'Remote'],
    ['restricted', ['AR'], [], 'Remote: Argentina'],
    ['restricted', ['CL', 'AR', 'BR'], [], 'Remote: Argentina, Brazil, Chile'],
    [
      'restricted',
      ['UY', 'BR', 'AR', 'CL', 'CO'],
      [],
      'Remote: Argentina, Brazil +3',
    ],
    [
      'restricted',
      ['AR', 'BR', 'CA', 'US'],
      ['APAC', 'EMEA', 'LATAM', 'Canada', 'USA'],
      'Remote: APAC, EMEA, LATAM, Canada, USA',
    ],
  ] as const)(
    'writes the %s line for %p (%p)',
    (scope, codes, words, expected) => {
      expect(remoteLocationText(scope, codes, words)).toBe(expected);
    },
  );

  it('picks the newest valid date', () => {
    const older = new Date('2026-09-01T00:00:00Z');
    const newer = new Date('2026-10-01T00:00:00Z');

    expect(newestDate([older, undefined, new Date('x'), newer, null])).toBe(
      newer,
    );
    expect(newestDate([new Date('x'), undefined])).toBeUndefined();
    expect(newestDate([])).toBeUndefined();
  });

  it('caps long descriptions with an ellipsis', () => {
    expect(capDescription('short')).toBe('short');
    const capped = capDescription('word '.repeat(5000));
    expect(capped).toHaveLength(MAX_LISTING_DESCRIPTION_LENGTH);
    expect(capped.endsWith('…')).toBe(true);
  });

  it('never cuts an emoji in half when it caps a description', () => {
    const capped = capDescription('x'.repeat(11998) + '\u{1F600}' + 'tail');

    // The high surrogate the cut kept is dropped before the ellipsis.
    expect(capped.length).toBe(11999);
    expect(capped.slice(-3)).toBe('xx…');
    expect(capped.length).toBeLessThanOrEqual(MAX_LISTING_DESCRIPTION_LENGTH);
    // No lone surrogate: every UTF-16 surrogate is half of a pair.
    expect(/\p{Cs}/u.test(capped)).toBe(false);
  });

  it('replaces every lone surrogate with U+FFFD and keeps whole pairs', () => {
    expect(wellFormedText('a\ud83d b \ude00 c \u{1F600}')).toBe(
      'a� b � c \u{1F600}',
    );
    expect(wellFormedText('plain')).toBe('plain');
  });

  it('makes a text storable: no NUL, no lone surrogate, the rest unchanged', () => {
    expect(storableText('a\u0000b\u0000 \ud83d c \u{1F600}')).toBe(
      'ab � c \u{1F600}',
    );
    expect(storableText('plain')).toBe('plain');
    const once = storableText('x\u0000\udc00y');
    expect(storableText(once)).toBe(once);
  });

  it('cuts a storable text to a length without leaving half of an emoji', () => {
    // The cut at 3 would keep the first half of the emoji: it is dropped.
    expect(storableCut('ab\u{1F600}cd', 3)).toBe('ab');
    expect(storableCut('ab\u{1F600}cd', 4)).toBe('ab\u{1F600}');
    expect(storableCut('abcdef', 4)).toBe('abcd');
    expect(storableCut('short', 50)).toBe('short');
    expect(storableCut('abc', 0)).toBe('');
    // Made storable first: the NUL goes before the cut counts.
    expect(storableCut('a\u0000b\ud83dcd', 3)).toBe('ab�');
    for (const max of [1, 2, 3, 4, 5, 6]) {
      const cut = storableCut('\u{1F600}\u{1F600}\u{1F600}', max);
      expect(cut.length).toBeLessThanOrEqual(max);
      expect(/\p{Cs}/u.test(cut)).toBe(false);
    }
  });

  it('reads numeric job ids', () => {
    expect(numericJobId(152539)).toBe('152539');
    expect(numericJobId(' 42 ')).toBe('42');
    expect(numericJobId(-3)).toBeNull();
    expect(numericJobId('abc')).toBeNull();
    expect(numericJobId(undefined)).toBeNull();
  });

  it('reads strings, string lists and number lists defensively', () => {
    expect(stringOr('a', 'b')).toBe('a');
    expect(stringOr(3, 'b')).toBe('b');
    expect(stringArray(['a', ' ', 3, 'b'])).toEqual(['a', 'b']);
    expect(stringArray('a')).toEqual([]);
    expect(numberArray([-3, 'x', null, 5.5, Number.NaN])).toEqual([-3, 5.5]);
  });
});
