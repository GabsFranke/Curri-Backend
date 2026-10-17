import { RemoteScope, SalaryPeriod } from '../../types/job.types';
import { SENIORITIES, Seniority } from '../../types/job-search.types';
import { countryName } from '../countries/countries.util';

/**
 * Shared helpers that turn provider fields into {@link JobListing} values.
 * Each provider passes its own vocabulary (label tables); the rules live
 * here once.
 */

/** Longest description a provider listing keeps (see `JobListing.description`). */
export const MAX_LISTING_DESCRIPTION_LENGTH = 12000;

/** Location restriction lists shown in full up to this many names. */
const MAX_NAMED_LOCATIONS = 3;

/**
 * A label as compared with a provider table: accents removed, lowercase,
 * letters only ("Full-Time" is "fulltime", "Prácticas" is "practicas").
 */
export function normalizeLabel(value: unknown): string {
  return typeof value === 'string'
    ? value
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z]/g, '')
    : '';
}

/**
 * The value of the first label (a string or an array of them) that
 * `table` knows, by {@link normalizeLabel}; undefined when none is known.
 */
export function firstKnownLabel<T>(
  labels: unknown,
  table: Readonly<Record<string, T>>,
): T | undefined {
  for (const label of Array.isArray(labels)
    ? (labels as unknown[])
    : [labels]) {
    const value = table[normalizeLabel(label)];
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

/**
 * The most junior level among `labels` that `table` maps to a
 * {@link Seniority}; undefined when none is known (the title classifier
 * decides at upsert).
 */
export function mostJuniorLevel(
  labels: readonly unknown[],
  table: Readonly<Record<string, Seniority>>,
): Seniority | undefined {
  const ranks = labels
    .map((label) => table[normalizeLabel(label)])
    .filter((level): level is Seniority => level !== undefined)
    .map((level) => SENIORITIES.indexOf(level));
  return ranks.length > 0 ? SENIORITIES[Math.min(...ranks)] : undefined;
}

/**
 * How many of each salary period make a year: 2080 working hours (52 weeks
 * of 40 hours), 260 days, 52 weeks, 12 months.
 */
export const SALARY_PERIOD_MULTIPLIERS: Readonly<Record<SalaryPeriod, number>> =
  {
    hour: 2080,
    day: 260,
    week: 52,
    month: 12,
    year: 1,
  };

/**
 * Minimum and maximum salary per year: each amount times the multiplier of
 * `period` in `periodTable` (looked up by {@link normalizeLabel}), rounded,
 * plus the period as posted (the {@link SalaryPeriod} of that multiplier,
 * only when an amount is kept). An amount that is not a finite number is
 * left out, and both are left out when the period is unknown (an amount of
 * unknown period cannot be compared with annual salaries).
 */
export function annualizeSalary(
  min: unknown,
  max: unknown,
  period: unknown,
  periodTable: Readonly<Record<string, number>>,
): { min?: number; max?: number; period?: SalaryPeriod } {
  const multiplier = periodTable[normalizeLabel(period)];
  const annual = (amount: unknown): number | undefined =>
    typeof amount === 'number' &&
    Number.isFinite(amount) &&
    multiplier !== undefined
      ? Math.round(amount * multiplier)
      : undefined;
  const result: { min?: number; max?: number; period?: SalaryPeriod } = {
    min: annual(min),
    max: annual(max),
  };
  const posted = (
    Object.keys(SALARY_PERIOD_MULTIPLIERS) as SalaryPeriod[]
  ).find((each) => SALARY_PERIOD_MULTIPLIERS[each] === multiplier);
  if (posted && (result.min !== undefined || result.max !== undefined)) {
    result.period = posted;
  }
  return result;
}

/**
 * The location line of a remote listing: "Remote, worldwide"; "Remote" when
 * who may apply is unknown; the provider's own words when it named regions
 * ("Remote: LATAM, Canada, USA", every word); else the English names of
 * `codes`, alphabetical ("Remote: Argentina, Brazil, Chile"; past three
 * "Remote: Argentina, Brazil +33").
 */
export function remoteLocationText(
  scope: RemoteScope,
  codes: readonly string[],
  namedWords: readonly string[] = [],
): string {
  if (scope === 'worldwide') {
    return 'Remote, worldwide';
  }
  if (scope === 'unknown' || codes.length === 0) {
    return 'Remote';
  }
  if (namedWords.length > 0) {
    return `Remote: ${namedWords.join(', ')}`;
  }
  const names = codes.map(countryName).sort((a, b) => a.localeCompare(b, 'en'));
  if (names.length <= MAX_NAMED_LOCATIONS) {
    return `Remote: ${names.join(', ')}`;
  }
  return `Remote: ${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

/** The latest valid date of `dates`, or undefined when none is valid. */
export function newestDate(
  dates: ReadonlyArray<Date | null | undefined>,
): Date | undefined {
  let newest: Date | undefined;
  for (const date of dates) {
    if (
      date instanceof Date &&
      !Number.isNaN(date.getTime()) &&
      (!newest || date > newest)
    ) {
      newest = date;
    }
  }
  return newest;
}

/**
 * Cap a description at {@link MAX_LISTING_DESCRIPTION_LENGTH} characters,
 * including the trailing ellipsis when it is cut. A cut that would keep
 * only the first half of a surrogate pair (an emoji) drops that half, so
 * the text stays well formed.
 */
export function capDescription(description: string): string {
  if (description.length <= MAX_LISTING_DESCRIPTION_LENGTH) {
    return description;
  }
  let kept = description.substring(0, MAX_LISTING_DESCRIPTION_LENGTH - 1);
  if (/[\uD800-\uDBFF]$/.test(kept)) {
    kept = kept.slice(0, -1);
  }
  return kept.trimEnd() + '…';
}

/**
 * `text` with every lone UTF-16 surrogate (half of an emoji) replaced by
 * U+FFFD: Postgres rejects one inside jsonb and Prisma inside a `text[]`
 * parameter. A well-formed text comes back unchanged.
 */
export function wellFormedText(text: string): string {
  return text.replace(/\p{Cs}/gu, '�');
}

/**
 * `text` as the database takes it: without NUL characters, which Postgres
 * text cannot hold, and with every lone surrogate as U+FFFD
 * ({@link wellFormedText}). A storable text comes back unchanged.
 */
export function storableText(text: string): string {
  return wellFormedText(
    text.includes('\u0000') ? text.split('\u0000').join('') : text,
  );
}

/**
 * `text` as the database takes it ({@link storableText}), cut to at most
 * `max` UTF-16 code units. A cut that would keep only the first half of a
 * surrogate pair (an emoji) drops that half too, so the cut text is still
 * storable: it holds no lone surrogate.
 */
export function storableCut(text: string, max: number): string {
  const cut = storableText(text).slice(0, Math.max(0, max));
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** A provider job id (a positive integer, or digits) as a string; null otherwise. */
export function numericJobId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  return typeof value === 'string' && /^\d+$/.test(value.trim())
    ? value.trim()
    : null;
}

/** `value` when it is a string, else `fallback`. */
export function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** The non-blank strings of an array; empty for anything else. */
export function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === 'string' && item.trim() !== '',
      )
    : [];
}

/** The finite numbers of an array; empty for anything else. */
export function numberArray(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is number =>
          typeof item === 'number' && Number.isFinite(item),
      )
    : [];
}
