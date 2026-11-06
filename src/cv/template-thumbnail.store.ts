import type { PrismaService } from '../database/prisma.service';

/** The card image of a template: a WebP the size of a gallery card. */
export const TEMPLATE_CARD_WIDTH = 480;
export const TEMPLATE_CARD_HEIGHT = 679;
export const TEMPLATE_CARD_WEBP_QUALITY = 70;
export const TEMPLATE_IMAGE_CONTENT_TYPE = 'image/webp';
/** The same URL comes back for an hour (`getCacheableUrl`): the browser may keep the image that long. */
export const TEMPLATE_IMAGE_CACHE_CONTROL = 'private, max-age=3600';
/** The page images of the large preview: 1200 wide, the first two pages only. */
export const TEMPLATE_PAGE_IMAGE_WIDTH = 1200;
export const TEMPLATE_PAGE_IMAGE_COUNT = 2;
export const TEMPLATE_PAGE_WEBP_QUALITY = 80;

/**
 * The queue that makes a template's card and page images (the thumbnail
 * debounce service). The templates service reaches it by this token, not by
 * its class: importing the class would close an import cycle (it imports the
 * CV and templates services) that leaves their injected types undefined.
 */
export const TEMPLATE_IMAGE_QUEUE = 'TEMPLATE_IMAGE_QUEUE';
export interface TemplateImageQueue {
  queueTemplateImages(templateId: string): void;
}

/** Where a template's image files live: the owner's folder, or `public` for a seed. */
export function templateImageFolder(sanitizedUserId: string | null): string {
  return `thumbnails/${sanitizedUserId ?? 'public'}/templates`;
}

/**
 * A new storage path for each generation (the template id and a timestamp): a
 * new image gets a new URL, so a browser never shows a cached older one. Page
 * images add `-p<n>` (1 based) to the card's name.
 */
export function templateImagePath(
  sanitizedUserId: string | null,
  templateId: string,
  options: { now?: number; extension?: string; page?: number } = {},
): string {
  const { now = Date.now(), extension = '.webp', page } = options;
  const pageSuffix = page === undefined ? '' : `-p${page}`;
  return `${templateImageFolder(sanitizedUserId)}/template-${templateId}-${now.toString(36)}${pageSuffix}${extension}`;
}

/**
 * True when the rest of a file name, after `template-<id>`, is one this code
 * writes or wrote: `.jpg`, `-<time>.jpg` (before the WebP cards) or `-<base36>.jpg` (a copy of an old card), or
 * `-<base36>.webp` and `-<base36>-p<n>.webp` (card and page images).
 */
export function isTemplateImageSuffix(rest: string): boolean {
  return (
    /^(-[0-9a-z]+)?\.jpg$/.test(rest) ||
    /^-[0-9a-z]+(-p[1-9])?\.webp$/.test(rest)
  );
}

/**
 * When a template image was generated (from its `-<time>` name: 8 base-36
 * digits of milliseconds until 2059), or null for other names. An older
 * `template-<uuid>.jpg` ends in 12 hex digits, so it never reads as a time.
 */
export function templateImageGeneratedAt(
  fileNameOrUrl: string,
  now: number = Date.now(),
): number | null {
  const match = /\/template-.+-([0-9a-z]{8})(-p[1-9])?\.webp$/.exec(
    fileNameOrUrl,
  );
  if (!match) {
    return null;
  }
  const time = parseInt(match[1], 36);
  return Number.isFinite(time) && time <= now ? time : null;
}

/** What happened to a key save. */
export type TemplateImageSave = 'saved' | 'superseded' | 'missing';

/**
 * Saves a template's card key with raw SQL, leaving `updated_at` alone, and
 * only if the key is still `previousKey` (the one read when the render
 * started): when two renders of one template overlap (two instances), the
 * first to save wins and the other is told it was `superseded`. `missing`
 * when the template is gone.
 */
export async function saveTemplateCardKey(
  prisma: Pick<PrismaService, '$executeRaw' | '$queryRaw'>,
  templateId: string,
  storageKey: string,
  previousKey: string | null,
): Promise<TemplateImageSave> {
  const updated = await prisma.$executeRaw`
    UPDATE "user_content"."templates"
    SET "preview_image_url" = ${storageKey}
    WHERE "id" = ${templateId}
      AND "preview_image_url" IS NOT DISTINCT FROM ${previousKey}
  `;
  return updated > 0 ? 'saved' : await foundOrMissing(prisma, templateId);
}

/** The same for the page image keys (`preview_pages`, a JSON array of keys). */
export async function saveTemplatePageKeys(
  prisma: Pick<PrismaService, '$executeRaw' | '$queryRaw'>,
  templateId: string,
  keys: string[],
  previousKeys: string[] | null,
): Promise<TemplateImageSave> {
  const next = JSON.stringify(keys);
  const previous = previousKeys === null ? null : JSON.stringify(previousKeys);
  const updated = await prisma.$executeRaw`
    UPDATE "user_content"."templates"
    SET "preview_pages" = ${next}::jsonb
    WHERE "id" = ${templateId}
      AND "preview_pages" IS NOT DISTINCT FROM ${previous}::jsonb
  `;
  return updated > 0 ? 'saved' : await foundOrMissing(prisma, templateId);
}

async function foundOrMissing(
  prisma: Pick<PrismaService, '$queryRaw'>,
  templateId: string,
): Promise<TemplateImageSave> {
  const rows = await prisma.$queryRaw<Array<{ found: number }>>`
    SELECT 1 AS found FROM "user_content"."templates" WHERE "id" = ${templateId}
  `;
  return rows.length > 0 ? 'superseded' : 'missing';
}

/** The page keys of a `preview_pages` value; anything that is not an array of strings is none. */
export function pageKeysOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === 'string')
    : [];
}
