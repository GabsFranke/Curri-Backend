import type { PrismaService } from '../database/prisma.service';

/**
 * CV thumbnails are WebP (smaller and sharper than the JPEGs of before,
 * whose keys end in `.jpg`).
 */
export const CV_THUMBNAIL_EXTENSION = '.webp';
export const CV_THUMBNAIL_CONTENT_TYPE = 'image/webp';
/** The same URL comes back for an hour (`getCacheableUrl`): the browser may keep the image that long. */
export const CV_THUMBNAIL_CACHE_CONTROL = 'private, max-age=3600';
/** A thumbnail is the top of the CV's first page in A4 proportions, about the width of a gallery tile. */
export const CV_THUMBNAIL_WIDTH = 160;
export const CV_THUMBNAIL_HEIGHT = 226;
export const CV_THUMBNAIL_WEBP_QUALITY = 60;

/**
 * A new storage path for each generation (the CV id and a timestamp): a new
 * image gets a new URL, so a browser never shows a cached older one.
 */
export function cvThumbnailPath(
  sanitizedUserId: string,
  cvId: string,
  extension: string = CV_THUMBNAIL_EXTENSION,
  now: number = Date.now(),
): string {
  return `thumbnails/${sanitizedUserId}/cvs/cv-${cvId}-${now.toString(36)}${extension}`;
}

/** A CV needs a thumbnail generated when it has none, or an old JPEG one. */
export function needsCvThumbnail(
  storageKey: string | null | undefined,
): boolean {
  return !storageKey || !storageKey.endsWith(CV_THUMBNAIL_EXTENSION);
}

/**
 * Saves a CV's thumbnail key with raw SQL, leaving `updated_at` alone (a
 * Prisma update would bump it and move the CV into "Latest"). Returns false
 * when the CV is gone or not the user's.
 */
export async function saveCvThumbnailKey(
  prisma: Pick<PrismaService, '$executeRaw'>,
  auth0UserId: string,
  cvId: string,
  storageKey: string,
): Promise<boolean> {
  const updated = await prisma.$executeRaw`
    UPDATE "user_content"."cv_metadata"
    SET "thumbnail_storage_location_key" = ${storageKey}
    WHERE "id" = ${cvId} AND "auth0_user_id" = ${auth0UserId}
  `;
  return updated > 0;
}
