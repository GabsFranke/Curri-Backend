/**
 * `class-transformer` helpers for jobs request DTOs.
 *
 * Both read the ORIGINAL plain value (`obj[key]`) rather than `value`: the
 * global `ValidationPipe` runs with `enableImplicitConversion`, which has
 * already turned the string `'false'` into the boolean `true` by the time a
 * `@Transform` sees `value`.
 */
interface RawTransformParams {
  obj: Record<string, unknown>;
  key: string;
}

/** ASCII control characters (NUL included), which Postgres text rejects. */
// eslint-disable-next-line no-control-regex -- matching control chars is the point
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/**
 * Parses a boolean flag that may arrive as a query string.
 *
 * `'true'` and `'false'` become booleans, `''` becomes `undefined` (treated as
 * absent), and anything else is passed through unchanged so `@IsBoolean()`
 * rejects it with a 400 instead of it being silently ignored.
 *
 * @example `@IsOptional() @Transform(toBooleanFlag) @IsBoolean() remote?: boolean;`
 */
export function toBooleanFlag({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  if (raw === '') {
    return undefined;
  }
  return raw;
}

/**
 * A currency code trimmed and uppercased. Non-strings are passed through
 * unchanged so `@IsString()` rejects them.
 */
export function toCurrencyCode({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  return typeof raw === 'string' ? raw.trim().toUpperCase() : raw;
}

/**
 * Trims a string value. Non-strings (for example an array from a repeated
 * query parameter) are passed through unchanged so `@IsString()` rejects them
 * instead of implicit conversion joining them into one string.
 */
export function trimString({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  return typeof raw === 'string' ? raw.trim() : raw;
}

/**
 * Trims every string item of an array field, turning control characters
 * (NUL included, which Postgres rejects) into spaces first, so they end in a
 * 400 from the length check instead of a 500 from the database. Non-arrays
 * and non-string items pass through unchanged so the validators reject them.
 */
export function trimStringItems({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  return Array.isArray(raw)
    ? raw.map((item: unknown) =>
        typeof item === 'string'
          ? item.replace(CONTROL_CHARS, ' ').trim()
          : item,
      )
    : raw;
}

/**
 * Turns an empty query value into `undefined` (absent) for an integer field;
 * any other value passes as implicit conversion made it. Without this,
 * `?salaryMin=` would become `0`.
 *
 * @example `@IsOptional() @Transform(emptyAsAbsent) @IsInt() salaryMin?: number;`
 */
export function emptyAsAbsent({
  obj,
  key,
  value,
}: RawTransformParams & { value: unknown }): unknown {
  return obj[key] === '' ? undefined : value;
}

/**
 * A free-text filter term as compared and stored: control characters
 * (NUL included) become spaces, whitespace runs one space, trimmed. A term
 * of only control characters becomes `''`.
 */
export function cleanFilterTerm(term: string): string {
  return term.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Splits a comma-separated query string value into trimmed, non-empty items.
 * Anything that is not a string (for example an array from a repeated query
 * parameter) passes through unchanged for the validators.
 *
 * @example `?sources=himalayas, jobicy` becomes `['himalayas', 'jobicy']`
 */
export function splitCommaList({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  if (typeof raw !== 'string') {
    return raw;
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/**
 * Normalizes a list of ISO country codes from a JSON body: each string item
 * trimmed and uppercased, repeats dropped (first kept). Non-arrays and
 * non-string items pass through unchanged so the validators reject them.
 *
 * @example `['ar', ' BR ', 'AR']` becomes `['AR', 'BR']`
 */
export function toCountryCodes({ obj, key }: RawTransformParams): unknown {
  return normalizeCountryCodes(obj[key]);
}

/**
 * {@link toCountryCodes} for a comma-separated query value
 * (`?eligibleCountries=AR,br`); an array (a repeated key) is normalized the
 * same way and left for the validators.
 */
export function toCountryCodeQueryList({
  obj,
  key,
}: RawTransformParams): unknown {
  const raw = obj[key];
  return normalizeCountryCodes(
    typeof raw === 'string'
      ? raw.split(',').filter((item) => item.trim() !== '')
      : raw,
  );
}

function normalizeCountryCodes(raw: unknown): unknown {
  if (!Array.isArray(raw)) {
    return raw;
  }
  const seen = new Set<string>();
  const items: unknown[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'string') {
      items.push(item);
      continue;
    }
    const code = item.trim().toUpperCase();
    if (!seen.has(code)) {
      seen.add(code);
      items.push(code);
    }
  }
  return items;
}

/**
 * Normalizes a free-text filter list from a JSON body: each string item is
 * cleaned ({@link cleanFilterTerm}), and case-insensitive duplicates are
 * dropped (first spelling kept). Non-arrays and non-string items pass
 * through unchanged so the validators reject them; a blank item stays for
 * the length check.
 */
export function toTermItems({ obj, key }: RawTransformParams): unknown {
  return normalizeTermItems(obj[key]);
}

/**
 * {@link toTermItems} for a repeated query key: `?t=a&t=b` arrives as an
 * array and a single `?t=a` as a string, which becomes a one-item list.
 * Items are never split on commas (company names contain them).
 */
export function toRepeatedTermList({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  return normalizeTermItems(typeof raw === 'string' ? [raw] : raw);
}

function normalizeTermItems(raw: unknown): unknown {
  if (!Array.isArray(raw)) {
    return raw;
  }
  const seen = new Set<string>();
  const items: unknown[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'string') {
      items.push(item);
      continue;
    }
    const term = cleanFilterTerm(item);
    const dedupeKey = term.toLowerCase();
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      items.push(term);
    }
  }
  return items;
}
