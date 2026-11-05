import { Prisma } from '@prisma/client';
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

/**
 * True when a storage path is one of this CV's own thumbnails
 * (`thumbnails/<user>/cvs/cv-<id>.jpg` or `cv-<id>-<time>.webp`). Thumbnails
 * are only ever signed, replaced or deleted through such a path, never through
 * a key pointing elsewhere.
 */
export function isOwnCvThumbnailPath(
  storagePath: string,
  sanitizedUserId: string,
  cvId: string,
): boolean {
  const prefix = `thumbnails/${sanitizedUserId}/cvs/cv-${cvId}`;
  if (!storagePath.startsWith(prefix)) {
    return false;
  }
  const rest = storagePath.slice(prefix.length);
  return /^(-[0-9a-z]+)?\.(jpg|webp)$/.test(rest);
}

/**
 * When a thumbnail file was generated or copied (from its `-<time>` name: 8
 * base-36 digits of milliseconds until 2059), or null for other names. An
 * older `cv-<uuid>.jpg` ends in 12 hex digits, so it never reads as a time.
 */
export function cvThumbnailGeneratedAt(
  fileNameOrUrl: string,
  now: number = Date.now(),
): number | null {
  const match = /\/cv-.+-([0-9a-z]{8})\.(webp|jpg)$/.exec(fileNameOrUrl);
  if (!match) {
    return null;
  }
  const time = parseInt(match[1], 36);
  // A time ahead of now is not one this code wrote.
  return Number.isFinite(time) && time <= now ? time : null;
}

/**
 * True when a CV's content has something to show (a name, a summary or any
 * entry): an empty draft keeps the gallery's typeset placeholder instead of a
 * blank page.
 */
export function hasCvContent(content: unknown): boolean {
  if (!content || typeof content !== 'object') {
    return false;
  }
  return Object.values(content as Record<string, unknown>).some(hasValue);
}

function hasValue(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(hasValue);
  }
  return false;
}

/**
 * How long after its thumbnail was generated a CV may be updated before the
 * thumbnail counts as stale (writes right after a render, clock skew).
 */
export const CV_THUMBNAIL_STALE_MARGIN_MS = 5 * 60 * 1000;

/**
 * A CV needs a thumbnail generated when it has none, an old JPEG one, or,
 * given when the CV was last updated, one generated more than
 * {@link CV_THUMBNAIL_STALE_MARGIN_MS} before that: its render after an
 * edit was lost (a deploy during the debounce) or failed. `updated_at` also
 * moves on writes that leave the page as it was (an application's count, a
 * download, a PDF, a favorite), so each of those costs one render too: a
 * known cost, kept for a check that needs no column of its own.
 */
export function needsCvThumbnail(
  storageKey: string | null | undefined,
  updatedAt?: Date | null,
): boolean {
  if (!storageKey || !storageKey.endsWith(CV_THUMBNAIL_EXTENSION)) {
    return true;
  }
  const generatedAt = cvThumbnailGeneratedAt(storageKey);
  return (
    !!updatedAt &&
    generatedAt !== null &&
    updatedAt.getTime() > generatedAt + CV_THUMBNAIL_STALE_MARGIN_MS
  );
}

/** What happened to a thumbnail key save. */
export type CvThumbnailSave = 'saved' | 'superseded' | 'missing';

/** The photo columns of a CV and of its user's profile, as a render started from them. */
export type ThumbnailPhoto = {
  cv: { key: string | null; focus: unknown };
  profile: { key: string | null; focus: unknown };
};

/** A focus bound as jsonb, so it is compared as stored whatever its key order. */
const focusParam = (focus: unknown): string | null =>
  focus === null || focus === undefined ? null : JSON.stringify(focus);

/**
 * Saves a CV's thumbnail key with raw SQL, leaving `updated_at` alone (a
 * Prisma update would bump it and move the CV into "Latest"), and only if the
 * key is still `previousKey` and, given `photo`, the CV's and the profile's
 * photo and framing are still what the render started from (a photo change
 * clears the key, so a render that began with none could not tell by the key
 * alone): when two renders of one CV overlap (two instances), or a photo
 * changes under a render, the first to save wins and the other is told it was
 * `superseded`. `missing` when the CV is gone or not the user's.
 */
export async function saveCvThumbnailKey(
  prisma: Pick<PrismaService, '$executeRaw' | '$queryRaw'>,
  auth0UserId: string,
  cvId: string,
  storageKey: string,
  previousKey: string | null,
  photo?: ThumbnailPhoto,
): Promise<CvThumbnailSave> {
  const samePhoto = photo
    ? Prisma.sql`
      AND "photo_storage_key" IS NOT DISTINCT FROM ${photo.cv.key}
      AND "photo_focus" IS NOT DISTINCT FROM ${focusParam(photo.cv.focus)}::jsonb
      AND EXISTS (
        SELECT 1 FROM "identity_billing"."app_users" AS u
        WHERE u."auth0_user_id" = "cv_metadata"."auth0_user_id"
          AND u."photo_storage_key" IS NOT DISTINCT FROM ${photo.profile.key}
          AND u."photo_focus" IS NOT DISTINCT FROM ${focusParam(photo.profile.focus)}::jsonb
      )`
    : Prisma.empty;
  const updated = await prisma.$executeRaw`
    UPDATE "user_content"."cv_metadata"
    SET "thumbnail_storage_location_key" = ${storageKey}
    WHERE "id" = ${cvId} AND "auth0_user_id" = ${auth0UserId}
      AND "thumbnail_storage_location_key" IS NOT DISTINCT FROM ${previousKey}
      ${samePhoto}
  `;
  if (updated > 0) {
    return 'saved';
  }
  const rows = await prisma.$queryRaw<Array<{ found: number }>>`
    SELECT 1 AS found FROM "user_content"."cv_metadata"
    WHERE "id" = ${cvId} AND "auth0_user_id" = ${auth0UserId}
  `;
  return rows.length > 0 ? 'superseded' : 'missing';
}
