import type { Prisma } from '@prisma/client';

/** Whether a JSON column value is a plain object (not null or an array). */
export function isJsonObject(
  value: Prisma.JsonValue | undefined,
): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
