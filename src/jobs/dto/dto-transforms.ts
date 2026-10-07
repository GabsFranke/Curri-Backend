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
 * Trims a string value. Non-strings (for example an array from a repeated
 * query parameter) are passed through unchanged so `@IsString()` rejects them
 * instead of implicit conversion joining them into one string.
 */
export function trimString({ obj, key }: RawTransformParams): unknown {
  const raw = obj[key];
  return typeof raw === 'string' ? raw.trim() : raw;
}
