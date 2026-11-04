import { BadRequestException, Inject, Injectable } from '@nestjs/common';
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
const MAX_EDGE = 800;
const QUALITIES = [82, 70, 55];
const MAX_BYTES = 180 * 1024;
const CACHE_LIMIT = 64;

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
 * Turns an upload into the stored photo: a JPEG of at most 800 px a side,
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
  /** Keys never change content (every upload has a new key), so no invalidation. */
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
      data: { photo_storage_key: key },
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
        data: { photo_storage_key: null },
      });
    }
    // Always, so a retry after a failed clear still clears
    await this.clearRenders(userId);
    await this.deleteFile(key);
  }

  /**
   * The photo as a data URI, null when the user has none.
   * @throws when the stored file cannot be read; callers decide what to do.
   */
  async dataUriFor(userId: string): Promise<string | null> {
    const key = await this.currentKey(userId);
    if (!key) return null;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const bytes = await this.storage.read(key);
    const uri = `data:image/jpeg;base64,${bytes.toString('base64')}`;
    this.cache.set(key, uri);
    if (this.cache.size > CACHE_LIMIT) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return uri;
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
