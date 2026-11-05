import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { getErrorMessage } from '../common/utils/error.utils';
import { sanitizeUserIdForStorage } from '../common/utils/path-sanitization.utils';
import type { StorageService } from '../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { PLACEHOLDER_PHOTO } from './constants/placeholder-photo';
import { isOwnCvThumbnailPath } from './cv-thumbnail.store';

const NOT_AN_IMAGE = 'The photo must be a JPEG, PNG or WebP image';
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const MAX_INPUT_PIXELS = 50_000_000;
const MAX_EDGE = 1600;
const MAX_BYTES = 400 * 1024;
const CROP_EDGE = 800;
const CROP_MAX_BYTES = 180 * 1024;
const QUALITIES = [82, 70, 55];
const CACHE_LIMIT = 64;
const DATA_URI_PREFIX = 'data:image/jpeg;base64,';

/** What the user put in the centre of the photo, and how close. */
export type PhotoFocus = { x: number; y: number; zoom: number };

/** A new photo centres a little above its middle, where faces usually are. */
export const DEFAULT_PHOTO_FOCUS: PhotoFocus = { x: 0.5, y: 0.38, zoom: 1 };

/**
 * The pixels the focus keeps: centred on (x, y), as far each way as the
 * nearest edge allows divided by the zoom, in whole pixels, at least 1 px,
 * inside the image.
 */
export function focusRect(
  width: number,
  height: number,
  focus: PhotoFocus,
): { left: number; top: number; width: number; height: number } {
  const span = (size: number, at: number) => {
    const half = Math.min(at, 1 - at) / focus.zoom;
    const start = Math.max(0, Math.round((at - half) * size));
    const end = Math.min(size, Math.round((at + half) * size));
    const length = Math.max(1, end - start);
    return { start: Math.min(start, size - length), length };
  };
  const horizontal = span(width, focus.x);
  const vertical = span(height, focus.y);
  return {
    left: horizontal.start,
    top: vertical.start,
    width: horizontal.length,
    height: vertical.length,
  };
}

/**
 * The stored photo cropped to its focus and fitted inside 800 by 800, the
 * JPEG the templates print.
 */
export function cropPhoto(jpeg: Buffer, focus: PhotoFocus): Promise<Buffer> {
  return oneAtATime(async () => {
    const meta = await sharp(jpeg).metadata();
    const rect = focusRect(meta.width ?? 1, meta.height ?? 1, focus);
    let out = Buffer.alloc(0);
    for (const quality of QUALITIES) {
      out = await sharp(jpeg)
        .extract(rect)
        .resize({
          width: CROP_EDGE,
          height: CROP_EDGE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.length <= CROP_MAX_BYTES) break;
    }
    return out;
  });
}

/** The stored focus, or null when the column holds anything but a focus. */
function parseFocus(value: unknown): PhotoFocus | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, zoom } = value as Record<string, unknown>;
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom)
    ? { x: x as number, y: y as number, zoom: zoom as number }
    : null;
}

/**
 * The data with the photo the template prints: the user's, or the placeholder.
 * Returns a new object; the data is not changed.
 */
export function withPhoto(
  data: Record<string, unknown>,
  photo: string | null,
): Record<string, unknown> {
  const aboutMe = data.about_me;
  const base =
    typeof aboutMe === 'object' && aboutMe !== null && !Array.isArray(aboutMe)
      ? (aboutMe as Record<string, unknown>)
      : {};
  return {
    ...data,
    about_me: { ...base, photo: photo ?? PLACEHOLDER_PHOTO },
  };
}

let turn: Promise<unknown> = Promise.resolve();

/**
 * Runs tasks one at a time per process, so a burst of slow images cannot fill
 * the thread pool sharp works in. A failed task does not stop the next.
 */
export function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = turn.then(task);
  turn = run.catch(() => undefined);
  return run;
}

/**
 * Turns an upload into the stored photo: a JPEG of at most 1600 px a side,
 * orientation applied, transparency on white, all metadata dropped. The real
 * format is read from the bytes, whatever the client claimed.
 * @throws BadRequestException when the bytes are not a JPEG, PNG or WebP.
 */
export function normalizePhoto(input: Buffer): Promise<Buffer> {
  return oneAtATime(() => normalize(input));
}

async function normalize(input: Buffer): Promise<Buffer> {
  try {
    const format = (
      await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()
    ).format;
    if (!format || !ACCEPTED_FORMATS.has(format)) {
      throw new BadRequestException(NOT_AN_IMAGE);
    }
    let out = Buffer.alloc(0);
    for (const quality of QUALITIES) {
      out = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .resize({
          width: MAX_EDGE,
          height: MAX_EDGE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (out.length <= MAX_BYTES) break;
    }
    return out;
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException(NOT_AN_IMAGE);
  }
}

/** The user's CV photo: one file in storage, its key on the user's row. */
@Injectable()
export class UserPhotoService {
  /** Keyed by file key (the file) or key and focus (its crop); neither changes content, so no invalidation. */
  private readonly cache = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly logger: LoggerService,
  ) {}

  async upload(
    userId: string,
    buffer: Buffer,
  ): Promise<{ photo_storage_key: string }> {
    const jpeg = await normalizePhoto(buffer);
    const key = `users/${sanitizeUserIdForStorage(userId)}/photos/${randomUUID()}.jpg`;
    await this.storage.upload(jpeg, key, 'image/jpeg');
    const previous = await this.currentKey(userId);
    await this.prisma.appUser.update({
      where: { auth0_user_id: userId },
      data: { photo_storage_key: key, photo_focus: Prisma.DbNull },
    });
    await this.clearRenders(userId);
    await this.deleteFile(previous);
    return { photo_storage_key: key };
  }

  async remove(userId: string): Promise<void> {
    const key = await this.currentKey(userId);
    if (key) {
      await this.prisma.appUser.update({
        where: { auth0_user_id: userId },
        data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
      });
    }
    // Always, so a retry after a failed clear still clears
    await this.clearRenders(userId);
    await this.deleteFile(key);
  }

  /**
   * Saves how the photo is framed. The stored PDFs and thumbnails show the old
   * framing, so they go as they do on a photo change.
   * @throws BadRequestException when the user has no photo.
   */
  async setFocus(userId: string, focus: PhotoFocus): Promise<void> {
    if (!(await this.currentKey(userId))) {
      throw new BadRequestException('There is no photo to frame');
    }
    await this.prisma.appUser.update({
      where: { auth0_user_id: userId },
      data: { photo_focus: focus },
    });
    await this.clearRenders(userId);
  }

  /**
   * The photo cropped to its focus as a data URI, null when the user has none.
   * @throws when the stored file cannot be read; callers decide what to do.
   */
  async dataUriFor(userId: string): Promise<string | null> {
    const stored = await this.stored(userId);
    if (!stored) return null;
    return (await this.render(stored.key, stored.focus)).photo;
  }

  /**
   * What the editor needs: the cropped photo, the stored file whole, and the
   * focus (the default when none is stored). All null without a photo.
   * @throws when the stored file cannot be read.
   */
  async photoFor(userId: string): Promise<{
    photo: string | null;
    original: string | null;
    focus: PhotoFocus | null;
  }> {
    const stored = await this.stored(userId);
    if (!stored) return { photo: null, original: null, focus: null };
    return {
      ...(await this.render(stored.key, stored.focus)),
      focus: stored.focus,
    };
  }

  private async stored(
    userId: string,
  ): Promise<{ key: string; focus: PhotoFocus } | null> {
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { photo_storage_key: true, photo_focus: true },
    });
    if (!user?.photo_storage_key) return null;
    return {
      key: user.photo_storage_key,
      focus: parseFocus(user.photo_focus) ?? DEFAULT_PHOTO_FOCUS,
    };
  }

  /** The stored file and its crop as data URIs; each is read or cut once. */
  private async render(
    key: string,
    focus: PhotoFocus,
  ): Promise<{ photo: string; original: string }> {
    let original = this.cache.get(key);
    if (!original) {
      const bytes = await this.storage.read(key);
      original = `${DATA_URI_PREFIX}${bytes.toString('base64')}`;
      this.remember(key, original);
    }
    const cropKey = `${key}|${focus.x}|${focus.y}|${focus.zoom}`;
    let photo = this.cache.get(cropKey);
    if (!photo) {
      const cropped = await cropPhoto(
        Buffer.from(original.slice(DATA_URI_PREFIX.length), 'base64'),
        focus,
      );
      photo = `${DATA_URI_PREFIX}${cropped.toString('base64')}`;
      this.remember(cropKey, photo);
    }
    return { photo, original };
  }

  private remember(key: string, uri: string): void {
    this.cache.set(key, uri);
    if (this.cache.size > CACHE_LIMIT) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
  }

  private async currentKey(userId: string): Promise<string | null> {
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { photo_storage_key: true },
    });
    return user?.photo_storage_key ?? null;
  }

  private async deleteFile(key: string | null): Promise<void> {
    if (!key) return;
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete file ${key}: ${getErrorMessage(error)}`,
      );
    }
  }

  /**
   * What was rendered with the old photo goes: on each CV of the user on a
   * photo template, the thumbnail and the exported PDF are dropped (row, then
   * file) and a finalized CV goes back to draft, as any change to it does.
   * `updated_at` stays, so the list does not reorder. The list renders a new
   * thumbnail for a CV without one; a render in flight is dropped when it
   * saves, because it only writes over the key it read. A failed update
   * throws, so the user can retry; a failed file delete only logs.
   */
  private async clearRenders(userId: string): Promise<void> {
    const cvs = await this.prisma.cvMetadata.findMany({
      where: { auth0_user_id: userId, template: { has_photo_spot: true } },
      select: {
        id: true,
        status: true,
        status_before_archive: true,
        updated_at: true,
        thumbnail_storage_location_key: true,
        pdf_storage_location_key: true,
      },
    });
    for (const cv of cvs) {
      await this.prisma.cvMetadata.updateMany({
        where: { id: cv.id, auth0_user_id: userId },
        data: {
          thumbnail_storage_location_key: null,
          pdf_storage_location_key: null,
          ...(cv.status === 'FINALIZED' && { status: 'DRAFT' as const }),
          ...(cv.status_before_archive === 'FINALIZED' && {
            status_before_archive: 'DRAFT' as const,
          }),
          updated_at: cv.updated_at,
        },
      });
      await this.deleteThumbnail(
        userId,
        cv.id,
        cv.thumbnail_storage_location_key,
      );
      await this.deleteFile(cv.pdf_storage_location_key);
    }
  }

  /** The thumbnail key is a URL; the file is deleted by its storage path. */
  private async deleteThumbnail(
    userId: string,
    cvId: string,
    url: string | null,
  ): Promise<void> {
    if (!url) return;
    try {
      const path = this.storage.getPathFromUrl(url);
      if (!isOwnCvThumbnailPath(path, sanitizeUserIdForStorage(userId), cvId)) {
        this.logger.warn(
          `Not deleting thumbnail key of CV ${cvId}: not one of its thumbnail files`,
        );
        return;
      }
      await this.storage.delete(path);
    } catch (error) {
      this.logger.warn(
        `Could not delete thumbnail file of CV ${cvId}: ${getErrorMessage(error)}`,
      );
    }
  }
}
