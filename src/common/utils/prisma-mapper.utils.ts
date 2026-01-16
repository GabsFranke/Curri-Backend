import { Prisma } from '@prisma/client';
import { LoggerService } from 'src/logger/logger.service';

// Logger instance for this utility module
const logger = new LoggerService();
logger.setContext('PrismaMapperUtils');
logger.setPath('common/utils');

/**
 * Maps a Prisma.JsonValue (typically from a JSON field in Prisma) to a Record<string, unknown> | undefined
 * for DTOs, ensuring it's an object.
 * Logs a warning if the Prisma value is a primitive or an array, as DTOs expect an object for metadata.
 * @param prismaJson The Prisma.JsonValue to map.
 * @param itemIdForLogging The ID of the item being processed, for logging purposes.
 * @param itemTypeForLogging The type of the item (e.g., 'Award', 'Education'), for logging.
 * @returns A Record<string, unknown> if prismaJson is an object, otherwise undefined.
 */
export function mapPrismaJsonToDtoMetadata(
  prismaJson: Prisma.JsonValue | null | undefined,
  itemIdForLogging: string,
  itemTypeForLogging: string,
): Record<string, unknown> | undefined {
  if (prismaJson === null || prismaJson === undefined) {
    return undefined;
  }

  // Check if it's a non-array object
  if (typeof prismaJson === 'object' && !Array.isArray(prismaJson)) {
    // Prisma.JsonObject is compatible with Record<string, unknown>
    // However, Prisma.JsonValue also includes Prisma.NullJsonValue which is an enum
    // So, we ensure it's a plain object.
    // This check is robust enough for typical JSON object structures.
    return prismaJson as Record<string, unknown>;
  }

  // If it's an array or a primitive (string, number, boolean)
  logger.warn(
    `${itemTypeForLogging} item ${itemIdForLogging} has metadata of type ${typeof prismaJson}${Array.isArray(prismaJson) ? ' (array)' : ''}, expected a non-array object. Metadata will be undefined in DTO. Value: ${JSON.stringify(prismaJson)}`,
  );
  return undefined;
}
