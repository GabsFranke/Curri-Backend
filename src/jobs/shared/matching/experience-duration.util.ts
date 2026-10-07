/**
 * Parsing and aggregation helpers for the free-text date strings stored on
 * profile EXPERIENCE items.
 *
 * Profile dates are authored by users and by the extraction agents, so they
 * arrive in a wide mix of shapes ("2020-03", "March 2020", "03/2020", "2020",
 * "Present"). These helpers normalize that into real dates and turn a set of
 * possibly-overlapping employment periods into a single "years of experience"
 * figure.
 */

/** Values that mean "this role has not ended". */
const PRESENT_PATTERN =
  /^(present|current|now|ongoing|to\s*date|till\s*date)$/i;

/** First three letters of each month name → 1-based month number. */
const MONTH_PREFIXES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/**
 * Build a UTC date pinned to the first of the month.
 *
 * Day-level precision is deliberately discarded: profile dates are only
 * reliable to the month, and pinning to day 1 keeps month arithmetic exact.
 *
 * @returns the date, or null if the month is out of range
 */
function makeMonthDate(year: number, month: number): Date | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return new Date(Date.UTC(year, month - 1, 1));
}

/**
 * Parse one of the free-text date strings found on profile experience items.
 *
 * Recognizes `YYYY-MM-DD`, `YYYY-MM`, `MM-YYYY`, `YYYY`, `Month YYYY` (full or
 * abbreviated, with or without a trailing period), all with `-` or `/`
 * separators, plus the "present" family of words.
 *
 * @param value - the raw string from the profile item
 * @param now - injected clock, so "Present" is deterministic under test
 * @returns the parsed date, or null if the value is absent or unrecognized
 */
export function parseProfileDate(
  value: string | null | undefined,
  now: Date = new Date(),
): Date | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  if (PRESENT_PATTERN.test(trimmed)) return now;

  // YYYY-MM-DD — must be tried before YYYY-MM so the day is not read as a month.
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (match) return makeMonthDate(Number(match[1]), Number(match[2]));

  // YYYY-MM
  match = /^(\d{4})[-/](\d{1,2})$/.exec(trimmed);
  if (match) return makeMonthDate(Number(match[1]), Number(match[2]));

  // MM-YYYY
  match = /^(\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (match) return makeMonthDate(Number(match[2]), Number(match[1]));

  // YYYY — a bare year is treated as January of that year.
  match = /^(\d{4})$/.exec(trimmed);
  if (match) return makeMonthDate(Number(match[1]), 1);

  // "March 2020", "Mar 2020", "Mar. 2020", "Sept 2020"
  match = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(trimmed);
  if (match) {
    const month = MONTH_PREFIXES[match[1].toLowerCase().slice(0, 3)];
    if (month) return makeMonthDate(Number(match[2]), month);
  }

  return null;
}

/** A single employment period as stored on a profile experience item. */
export interface ExperiencePeriod {
  start_date?: string | null;
  end_date?: string | null;
}

/** A resolved, parsed employment interval in milliseconds since the epoch. */
interface ResolvedInterval {
  start: number;
  end: number;
}

/** The first instant of the month after `date`, in UTC. */
function startOfNextMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

/**
 * Resolve raw profile periods into concrete intervals.
 *
 * Three judgement calls matter here:
 *
 * - A period with an **absent or blank** end date is treated as ongoing, since
 *   that is how "I still work here" is usually recorded.
 * - A period with a **present but unparseable** end date is dropped entirely
 *   rather than assumed ongoing. Assuming ongoing would silently inflate the
 *   candidate's experience by years whenever a date is malformed, and
 *   over-reporting experience is worse than under-reporting it.
 * - A parsed end date names the **last month worked**, so the interval runs to
 *   the start of the following month (capped at now). "2020-03 to 2020-08" is
 *   six months, and a role that starts and ends in the same month counts as
 *   one month instead of being dropped.
 */
function resolveIntervals(
  periods: ExperiencePeriod[],
  now: Date,
): ResolvedInterval[] {
  const nowMs = now.getTime();
  const intervals: ResolvedInterval[] = [];

  for (const period of periods) {
    const start = parseProfileDate(period.start_date, now);
    if (!start) continue;

    const rawEnd = typeof period.end_date === 'string' ? period.end_date : '';
    const hasEndText = rawEnd.trim().length > 0;
    const parsedEnd = parseProfileDate(period.end_date, now);

    if (hasEndText && !parsedEnd) continue;

    // "Present" parses to now, and the cap below brings its next month back.
    const end = parsedEnd ? startOfNextMonth(parsedEnd) : now;
    const startMs = start.getTime();
    const endMs = Math.min(end.getTime(), nowMs);

    // Drop inverted ranges and roles that start in the future.
    if (endMs <= startMs) continue;

    intervals.push({ start: startMs, end: endMs });
  }

  return intervals;
}

/** Average milliseconds in a year, accounting for leap years. */
const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/**
 * Total years of professional experience across a set of employment periods.
 *
 * Overlapping periods are merged before summing, so concurrent roles (a
 * full-time job alongside a contract, or a promotion recorded as a second
 * entry) count once rather than doubling the total.
 *
 * @param periods - raw experience items from the user's profile
 * @param now - injected clock, so ongoing roles are deterministic under test
 * @returns years of experience, rounded to one decimal place; 0 when nothing
 *          could be parsed
 */
export function calculateYearsOfExperience(
  periods: ExperiencePeriod[],
  now: Date = new Date(),
): number {
  const intervals = resolveIntervals(periods, now);
  if (!intervals.length) return 0;

  intervals.sort((a, b) => a.start - b.start);

  let totalMs = 0;
  let currentStart = intervals[0].start;
  let currentEnd = intervals[0].end;

  for (let i = 1; i < intervals.length; i++) {
    const interval = intervals[i];
    if (interval.start <= currentEnd) {
      // Overlapping or adjacent — extend the open run instead of counting twice.
      currentEnd = Math.max(currentEnd, interval.end);
    } else {
      totalMs += currentEnd - currentStart;
      currentStart = interval.start;
      currentEnd = interval.end;
    }
  }
  totalMs += currentEnd - currentStart;

  return Math.round((totalMs / MS_PER_YEAR) * 10) / 10;
}
