import {
  parseProfileDate,
  calculateYearsOfExperience,
} from './experience-duration.util';

/** Fixed clock so "Present" and ongoing roles are deterministic. */
const NOW = new Date('2026-01-01T00:00:00.000Z');

describe('parseProfileDate', () => {
  it('returns null for absent, blank, or non-string values', () => {
    expect(parseProfileDate(null, NOW)).toBeNull();
    expect(parseProfileDate(undefined, NOW)).toBeNull();
    expect(parseProfileDate('', NOW)).toBeNull();
    expect(parseProfileDate('   ', NOW)).toBeNull();
    expect(parseProfileDate(42 as unknown as string, NOW)).toBeNull();
  });

  it('resolves the "present" family of words to the current date', () => {
    for (const value of ['Present', 'present', 'CURRENT', 'now', 'Ongoing']) {
      expect(parseProfileDate(value, NOW)).toEqual(NOW);
    }
  });

  it('parses YYYY-MM and YYYY/MM', () => {
    expect(parseProfileDate('2020-03', NOW)).toEqual(
      new Date(Date.UTC(2020, 2, 1)),
    );
    expect(parseProfileDate('2020/03', NOW)).toEqual(
      new Date(Date.UTC(2020, 2, 1)),
    );
  });

  it('parses a full YYYY-MM-DD without mistaking the day for the month', () => {
    // The day (07) must not be read as the month; March is the answer, not July.
    expect(parseProfileDate('2020-03-07', NOW)).toEqual(
      new Date(Date.UTC(2020, 2, 1)),
    );
  });

  it('parses MM/YYYY', () => {
    expect(parseProfileDate('03/2020', NOW)).toEqual(
      new Date(Date.UTC(2020, 2, 1)),
    );
  });

  it('treats a bare year as January of that year', () => {
    expect(parseProfileDate('2020', NOW)).toEqual(
      new Date(Date.UTC(2020, 0, 1)),
    );
  });

  it('parses month names, abbreviations, and trailing periods', () => {
    const march2020 = new Date(Date.UTC(2020, 2, 1));
    expect(parseProfileDate('March 2020', NOW)).toEqual(march2020);
    expect(parseProfileDate('Mar 2020', NOW)).toEqual(march2020);
    expect(parseProfileDate('Mar. 2020', NOW)).toEqual(march2020);
    expect(parseProfileDate('september 2020', NOW)).toEqual(
      new Date(Date.UTC(2020, 8, 1)),
    );
  });

  it('rejects out-of-range months and unrecognized text', () => {
    expect(parseProfileDate('2020-13', NOW)).toBeNull();
    expect(parseProfileDate('2020-00', NOW)).toBeNull();
    expect(parseProfileDate('Smarch 2020', NOW)).toBeNull();
    expect(parseProfileDate('sometime last year', NOW)).toBeNull();
  });
});

describe('calculateYearsOfExperience', () => {
  it('returns 0 when there are no periods', () => {
    expect(calculateYearsOfExperience([], NOW)).toBe(0);
  });

  it('measures a single closed period, counting the end month in full', () => {
    // January 2020 through December 2023 inclusive is 48 months.
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2020-01', end_date: '2023-12' }],
        NOW,
      ),
    ).toBe(4);
  });

  it('counts a non-January end month as worked', () => {
    // March through August inclusive is six months, not five.
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2020-03', end_date: '2020-08' }],
        NOW,
      ),
    ).toBe(0.5);
  });

  it('keeps a role that starts and ends in the same month', () => {
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2021-06', end_date: '2021-06' }],
        NOW,
      ),
    ).toBe(0.1);
  });

  it('treats a day-precision end date as the end of its month', () => {
    // October 2020 through December 2021 inclusive is 15 months.
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2020-10-01', end_date: '2021-12-31' }],
        NOW,
      ),
    ).toBe(1.3);
  });

  it('joins back-to-back roles without losing the month between them', () => {
    expect(
      calculateYearsOfExperience(
        [
          { start_date: '2020-01', end_date: '2020-12' },
          { start_date: '2021-01', end_date: '2021-12' },
        ],
        NOW,
      ),
    ).toBe(2);
  });

  it('treats an absent end date as ongoing', () => {
    expect(calculateYearsOfExperience([{ start_date: '2024-01' }], NOW)).toBe(
      2,
    );

    expect(
      calculateYearsOfExperience(
        [{ start_date: '2024-01', end_date: 'Present' }],
        NOW,
      ),
    ).toBe(2);
  });

  it('sums separate, non-overlapping periods', () => {
    expect(
      calculateYearsOfExperience(
        [
          { start_date: '2016-01', end_date: '2017-12' },
          { start_date: '2020-01', end_date: '2022-12' },
        ],
        NOW,
      ),
    ).toBe(5);
  });

  it('counts overlapping roles once instead of double-counting', () => {
    // A full-time role and a concurrent contract spanning the same window
    // is four years of experience, not seven.
    const years = calculateYearsOfExperience(
      [
        { start_date: '2020-01', end_date: '2023-12' },
        { start_date: '2021-01', end_date: '2023-12' },
      ],
      NOW,
    );

    expect(years).toBe(4);
  });

  it('merges partially overlapping roles into one span', () => {
    const years = calculateYearsOfExperience(
      [
        { start_date: '2018-01', end_date: '2020-12' },
        { start_date: '2020-01', end_date: '2022-12' },
      ],
      NOW,
    );

    expect(years).toBe(5);
  });

  it('drops a period whose end date is present but unparseable', () => {
    // Assuming "ongoing" here would silently invent years of experience.
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2010-01', end_date: 'garbage' }],
        NOW,
      ),
    ).toBe(0);
  });

  it('ignores periods with an unparseable or missing start date', () => {
    expect(
      calculateYearsOfExperience(
        [
          { start_date: 'whenever', end_date: '2024-01' },
          { end_date: '2024-01' },
        ],
        NOW,
      ),
    ).toBe(0);
  });

  it('ignores inverted ranges and clamps future end dates to now', () => {
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2024-01', end_date: '2020-01' }],
        NOW,
      ),
    ).toBe(0);

    // End date beyond "now" must not count time that has not happened yet.
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2024-01', end_date: '2030-01' }],
        NOW,
      ),
    ).toBe(2);

    // The inclusive end month is capped too: December 2025 ends at "now".
    expect(
      calculateYearsOfExperience(
        [{ start_date: '2024-01', end_date: '2025-12' }],
        NOW,
      ),
    ).toBe(2);
  });
});
