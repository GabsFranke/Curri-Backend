import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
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
import { cvNotFound } from './cv-errors';

const NOT_AN_IMAGE = 'The photo must be a JPEG, PNG or WebP image';
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const MAX_INPUT_PIXELS = 50_000_000;
const MAX_EDGE = 1600;
const MAX_BYTES = 400 * 1024;
const CANVAS_WIDTH = 640;
const CANVAS_HEIGHT = 800;
const FILL_BLUR = 24;
const CROP_MAX_BYTES = 180 * 1024;
const QUALITIES = [82, 70, 55];
const CACHE_LIMIT = 64;
const DATA_URI_PREFIX = 'data:image/jpeg;base64,';
const NO_PHOTO_TO_FRAME = 'There is no photo to frame';

/** The point of the photo at the canvas centre (0 to 1), and the zoom (0.4 to 3; 1 covers the canvas). */
export type PhotoFocus = { x: number; y: number; zoom: number };

/** A new photo centres a little above its middle, where faces usually are. */
const DEFAULT_FOCUS_Y = 0.38;

/**
 * The framing a photo starts with: zoom 1, centred across, a little above the
 * middle down, held where the canvas stays covered when the photo is taller
 * than the canvas at that scale.
 */
export function defaultFocusFor(width: number, height: number): PhotoFocus {
  const scale = Math.max(CANVAS_WIDTH / width, CANVAS_HEIGHT / height);
  const ph = height * scale;
  const half = CANVAS_HEIGHT / 2 / ph;
  const y =
    ph > CANVAS_HEIGHT
      ? Math.min(1 - half, Math.max(half, DEFAULT_FOCUS_Y))
      : 0.5;
  return { x: 0.5, y, zoom: 1 };
}

/**
 * Where the photo sits on the 640 by 800 canvas, in canvas px. `focus` is the
 * point of the photo at the canvas centre; zoom 1 means the photo just covers
 * the canvas. Nothing holds the photo back: any side it leaves bare is filled.
 */
export function photoPlacement(
  width: number,
  height: number,
  focus: PhotoFocus,
): { left: number; top: number; width: number; height: number } {
  const scale =
    Math.max(CANVAS_WIDTH / width, CANVAS_HEIGHT / height) * focus.zoom;
  const pw = width * scale;
  const ph = height * scale;
  return {
    left: CANVAS_WIDTH / 2 - focus.x * pw,
    top: CANVAS_HEIGHT / 2 - focus.y * ph,
    width: pw,
    height: ph,
  };
}

/**
 * The stored photo placed on a 640 by 800 canvas by its focus, the JPEG the
 * templates print. Gaps around a zoomed-out photo show the same photo,
 * covering the canvas and blurred. A photo that spills over one side and leaves
 * a gap on another gets both.
 */
export function framePhoto(jpeg: Buffer, focus: PhotoFocus): Promise<Buffer> {
  return oneAtATime(async () => {
    const meta = await sharp(jpeg).metadata();
    const placed = photoPlacement(meta.width ?? 1, meta.height ?? 1, focus);
    const resizedWidth = Math.max(1, Math.round(placed.width));
    const resizedHeight = Math.max(1, Math.round(placed.height));
    const left = Math.round(placed.left);
    const top = Math.round(placed.top);
    // The part of the resized photo that lands on the canvas
    const cutLeft = Math.max(0, -left);
    const cutTop = Math.max(0, -top);
    const atLeft = Math.max(0, left);
    const atTop = Math.max(0, top);
    const visible = {
      left: cutLeft,
      top: cutTop,
      width: Math.min(resizedWidth - cutLeft, CANVAS_WIDTH - atLeft),
      height: Math.min(resizedHeight - cutTop, CANVAS_HEIGHT - atTop),
    };
    const covers =
      visible.width === CANVAS_WIDTH && visible.height === CANVAS_HEIGHT;
    const part = await sharp(jpeg)
      .resize({ width: resizedWidth, height: resizedHeight, fit: 'fill' })
      .extract(visible)
      .toBuffer();
    const canvas = covers
      ? sharp(part)
      : sharp(
          await sharp(jpeg)
            .resize({
              width: CANVAS_WIDTH,
              height: CANVAS_HEIGHT,
              fit: 'cover',
            })
            .blur(FILL_BLUR)
            .toBuffer(),
        ).composite([{ input: part, left: atLeft, top: atTop }]);
    let out = Buffer.alloc(0);
    for (const quality of QUALITIES) {
      out = await canvas.clone().jpeg({ quality, mozjpeg: true }).toBuffer();
      if (out.length <= CROP_MAX_BYTES) break;
    }
    return out;
  });
}

/** The stored focus, or null when the column holds anything but a focus. */
function parseFocus(value: unknown): PhotoFocus | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, zoom } = value as Record<string, unknown>;
  const within = (n: unknown, min: number, max: number) =>
    typeof n === 'number' && n >= min && n <= max;
  return within(x, 0, 1) && within(y, 0, 1) && within(zoom, 0.4, 3)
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
      throw new BadRequestException({
        message: NOT_AN_IMAGE,
        code: 'PHOTO_NOT_AN_IMAGE',
      });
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
    throw new BadRequestException({
      message: NOT_AN_IMAGE,
      code: 'PHOTO_NOT_AN_IMAGE',
    });
  }
}

type StoredPhoto = { key: string; focus: PhotoFocus | null };

type PhotoView = {
  photo: string | null;
  original: string | null;
  focus: PhotoFocus | null;
};

/** The columns a CV takes to hold the profile's photo as its own. */
export type PhotoColumns = {
  photo_storage_key: string;
  photo_focus: Prisma.InputJsonValue | Prisma.NullTypes.DbNull;
};

/**
 * CV photos: files in storage, a key and a framing on the user's row (the
 * profile photo) and on each CV's row. A CV shows its own photo, else the
 * profile's. Files are immutable and each upload has a new key, so rows share
 * a key; a file goes when no row of the user uses it.
 */
@Injectable()
export class UserPhotoService {
  /** Keyed by file key (the file) or key and focus (its frame); neither changes content, so no invalidation. */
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
    const key = await this.storeFile(userId, buffer);
    // Read and replaced under the photo lock: two uploads at once would
    // otherwise both read the same previous key, and each release only that
    // one, leaving the key the first of them set with no row.
    const previous = await this.withPhotoLock(userId, async (tx) => {
      const user = await tx.appUser.findUnique({
        where: { auth0_user_id: userId },
        select: { photo_storage_key: true },
      });
      await tx.appUser.update({
        where: { auth0_user_id: userId },
        data: { photo_storage_key: key, photo_focus: Prisma.DbNull },
      });
      return user?.photo_storage_key ?? null;
    });
    try {
      await this.clearRenders(userId, { followersOnly: true });
    } finally {
      // The key is already replaced, so a retry could not find this file
      await this.releaseFile(userId, previous);
    }
    return { photo_storage_key: key };
  }

  /**
   * Removes the profile photo. CVs keep their own copies, unless `everywhere`:
   * then every CV of the user loses its own photo too.
   */
  async remove(userId: string, everywhere = false): Promise<void> {
    const key = await this.currentKey(userId);
    const keys = [key];
    let ownPhoto: Array<{ id: string }> = [];
    try {
      if (key) {
        await this.prisma.appUser.update({
          where: { auth0_user_id: userId },
          data: { photo_storage_key: null, photo_focus: Prisma.DbNull },
        });
      }
      if (everywhere) {
        const cvs = await this.prisma.cvMetadata.findMany({
          where: { auth0_user_id: userId, photo_storage_key: { not: null } },
          select: { id: true, photo_storage_key: true, updated_at: true },
        });
        keys.push(...cvs.map((cv) => cv.photo_storage_key));
        ownPhoto = cvs;
        for (const cv of cvs) {
          await this.writeCvPhoto(userId, cv.id, cv, {
            photo_storage_key: null,
            photo_focus: Prisma.DbNull,
          });
        }
      }
      // Always, so a retry after a failed clear still clears
      await this.clearRenders(
        userId,
        everywhere
          ? { hadOwnPhoto: ownPhoto.map((cv) => cv.id) }
          : { followersOnly: true },
      );
    } finally {
      // Keys already nulled are not found again by a retry, so their files
      // go now; a row still holding one keeps it
      for (const k of new Set(keys)) {
        await this.releaseFile(userId, k);
      }
    }
  }

  /**
   * Saves how the profile photo is framed. The stored PDFs and thumbnails of
   * the CVs following it show the old framing, so they go as they do on a
   * photo change.
   * @throws BadRequestException when the user has no photo.
   */
  async setFocus(userId: string, focus: PhotoFocus): Promise<void> {
    if (!(await this.currentKey(userId))) {
      throw new BadRequestException({
        message: NO_PHOTO_TO_FRAME,
        code: 'NO_PHOTO_TO_FRAME',
      });
    }
    await this.prisma.appUser.update({
      where: { auth0_user_id: userId },
      data: { photo_focus: focus },
    });
    await this.clearRenders(userId, { followersOnly: true });
  }

  /**
   * Sets the CV's own photo, with the default framing. A user without a
   * profile photo gets this one as theirs too, the starting point for CVs
   * made later.
   * @throws NotFoundException when the CV is not the user's.
   */
  async uploadForCv(
    userId: string,
    cvId: string,
    buffer: Buffer,
  ): Promise<{ photo_storage_key: string }> {
    const cv = await this.ownedCv(userId, cvId);
    const key = await this.storeFile(userId, buffer);
    try {
      await this.writeCvPhoto(userId, cvId, cv, {
        photo_storage_key: key,
        photo_focus: Prisma.DbNull,
      });
    } catch (error) {
      // No row holds the new file, so it would stay for good
      await this.releaseFile(userId, key);
      throw error;
    }
    try {
      const adopted = await this.prisma.appUser.updateMany({
        where: { auth0_user_id: userId, photo_storage_key: null },
        data: { photo_storage_key: key, photo_focus: Prisma.DbNull },
      });
      await this.clearRenders(userId, { cvId });
      // CVs without a photo of their own now show this one
      if (adopted.count > 0) {
        await this.clearRenders(userId, { followersOnly: true });
      }
    } finally {
      await this.releaseFile(userId, cv.photo_storage_key);
    }
    return { photo_storage_key: key };
  }

  /**
   * Frames the CV's photo. A CV that follows the profile photo takes it as its
   * own first, so the framing reaches no other CV.
   * @throws NotFoundException when the CV is not the user's.
   * @throws BadRequestException when there is no photo to frame.
   */
  async setFocusForCv(
    userId: string,
    cvId: string,
    focus: PhotoFocus,
  ): Promise<void> {
    const cv = await this.ownedCv(userId, cvId);
    const key = cv.photo_storage_key ?? (await this.currentKey(userId));
    if (!key)
      throw new BadRequestException({
        message: NO_PHOTO_TO_FRAME,
        code: 'NO_PHOTO_TO_FRAME',
      });
    await this.writeCvPhoto(
      userId,
      cvId,
      cv,
      { photo_storage_key: key, photo_focus: focus },
      // Taking the profile photo as its own: only while the profile still has
      // it, or the file may be gone by now
      cv.photo_storage_key
        ? {}
        : { photo_storage_key: null, app_user: { photo_storage_key: key } },
    );
    await this.clearRenders(userId, { cvId });
  }

  /**
   * Drops the CV's own photo and framing; it then shows the profile photo,
   * or the placeholder.
   * @throws NotFoundException when the CV is not the user's.
   */
  async removeForCv(userId: string, cvId: string): Promise<void> {
    const cv = await this.ownedCv(userId, cvId);
    try {
      if (cv.photo_storage_key) {
        await this.writeCvPhoto(userId, cvId, cv, {
          photo_storage_key: null,
          photo_focus: Prisma.DbNull,
        });
      }
      // Always, so a retry after a failed clear still clears
      await this.clearRenders(userId, { cvId });
    } finally {
      await this.releaseFile(userId, cv.photo_storage_key);
    }
  }

  /**
   * The photo a CV prints as a data URI: its own, else the profile's, null
   * when there is neither. A `cvId` that is not the user's counts as none.
   * @throws when the stored file cannot be read; callers decide what to do.
   */
  async dataUriFor(userId: string, cvId?: string): Promise<string | null> {
    const { stored } = await this.resolve(userId, cvId);
    if (!stored) return null;
    return (await this.render(stored.key, stored.focus)).photo;
  }

  /**
   * What the editor needs: the cropped photo, the stored file whole, and the
   * focus (the default for the photo when none is stored). All null without a
   * photo.
   * @throws when the stored file cannot be read.
   */
  async photoFor(userId: string): Promise<PhotoView> {
    return this.view((await this.resolve(userId)).stored);
  }

  /**
   * {@link photoFor} for a CV, with `own` saying the photo is the CV's own.
   * @throws NotFoundException when the CV is not the user's.
   */
  async photoForCv(
    userId: string,
    cvId: string,
  ): Promise<PhotoView & { own: boolean }> {
    await this.ownedCv(userId, cvId);
    const { stored, own } = await this.resolve(userId, cvId);
    return { ...(await this.view(stored)), own };
  }

  /**
   * The columns that give a CV the profile's photo and framing as its own, or
   * null when the user has no profile photo.
   */
  async profileColumns(
    userId: string,
    db: Pick<PrismaService, 'appUser'> = this.prisma,
  ): Promise<PhotoColumns | null> {
    const user = await db.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { photo_storage_key: true, photo_focus: true },
    });
    if (!user?.photo_storage_key) return null;
    return {
      photo_storage_key: user.photo_storage_key,
      photo_focus: user.photo_focus === null ? Prisma.DbNull : user.photo_focus,
    };
  }

  /**
   * Runs `write` in a transaction holding the user's photo lock. A write that
   * copies a photo key into a new row, and the count that lets a file go,
   * both take it, so a copy of a key cannot land between that count and the
   * delete.
   */
  withPhotoLock<T>(
    userId: string,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      return write(tx);
    });
  }

  /**
   * Deletes the file when no row of the user uses its key any more. A failure
   * to count or to delete only logs. The delete runs after the lock is let
   * go, so no pooled connection waits on storage; that leaves no window,
   * because the caller has already dropped the key from its own row, so a
   * copy made later reads it as gone.
   */
  async releaseFile(userId: string, key: string | null): Promise<void> {
    if (!key) return;
    try {
      const unused = await this.withPhotoLock(userId, async (tx) => {
        const where = { auth0_user_id: userId, photo_storage_key: key };
        const profile = await tx.appUser.count({ where });
        const cvs = await tx.cvMetadata.count({ where });
        return profile + cvs === 0;
      });
      if (!unused) return;
      await this.storage.delete(key);
    } catch (error) {
      this.logger.warn(
        `Could not delete file ${key}: ${getErrorMessage(error)}`,
      );
    }
  }

  private async view(stored: StoredPhoto | null): Promise<PhotoView> {
    if (!stored) return { photo: null, original: null, focus: null };
    return this.render(stored.key, stored.focus);
  }

  /** The CV's own photo, else the profile's, each with the framing stored beside its key. */
  private async resolve(
    userId: string,
    cvId?: string,
  ): Promise<{ stored: StoredPhoto | null; own: boolean }> {
    if (cvId) {
      const cv = await this.prisma.cvMetadata.findUnique({
        where: { id: cvId, auth0_user_id: userId },
        select: { photo_storage_key: true, photo_focus: true },
      });
      if (cv?.photo_storage_key) {
        return {
          stored: {
            key: cv.photo_storage_key,
            focus: parseFocus(cv.photo_focus),
          },
          own: true,
        };
      }
    }
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { photo_storage_key: true, photo_focus: true },
    });
    if (!user?.photo_storage_key) return { stored: null, own: false };
    return {
      stored: {
        key: user.photo_storage_key,
        focus: parseFocus(user.photo_focus),
      },
      own: false,
    };
  }

  private async ownedCv(
    userId: string,
    cvId: string,
  ): Promise<{ photo_storage_key: string | null; updated_at: Date }> {
    const cv = await this.prisma.cvMetadata.findUnique({
      where: { id: cvId, auth0_user_id: userId },
      select: { photo_storage_key: true, updated_at: true },
    });
    if (!cv) {
      throw cvNotFound(cvId);
    }
    return cv;
  }

  private async storeFile(userId: string, buffer: Buffer): Promise<string> {
    const jpeg = await normalizePhoto(buffer);
    const key = `users/${sanitizeUserIdForStorage(userId)}/photos/${randomUUID()}.jpg`;
    await this.storage.upload(jpeg, key, 'image/jpeg');
    return key;
  }

  /**
   * The stored file and its crop as data URIs; each is read or cut once. A
   * photo without a stored focus gets the default for its size.
   */
  private async render(
    key: string,
    stored: PhotoFocus | null,
  ): Promise<{ photo: string; original: string; focus: PhotoFocus }> {
    let original = this.cache.get(key);
    if (!original) {
      const bytes = await this.storage.read(key);
      original = `${DATA_URI_PREFIX}${bytes.toString('base64')}`;
      this.remember(key, original);
    }
    const bytes = Buffer.from(original.slice(DATA_URI_PREFIX.length), 'base64');
    let focus = stored;
    if (!focus) {
      const meta = await sharp(bytes).metadata();
      focus = defaultFocusFor(meta.width ?? 1, meta.height ?? 1);
    }
    const cropKey = `${key}|${focus.x}|${focus.y}|${focus.zoom}`;
    let photo = this.cache.get(cropKey);
    if (!photo) {
      const framed = await framePhoto(bytes, focus);
      photo = `${DATA_URI_PREFIX}${framed.toString('base64')}`;
      this.remember(cropKey, photo);
    }
    return { photo, original, focus };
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
   * Writes a CV's photo columns without moving `updated_at` (an autosave
   * compares it exactly, and the list orders by it).
   * @throws ConflictException when the CV keeps changing under the write.
   */
  private async writeCvPhoto(
    userId: string,
    cvId: string,
    seen: { updated_at: Date },
    data: Prisma.CvMetadataUpdateManyMutationInput,
    also: Prisma.CvMetadataWhereInput = {},
  ): Promise<void> {
    const written = await this.keepingUpdatedAt(
      userId,
      cvId,
      seen,
      () =>
        this.prisma.cvMetadata.findFirst({
          where: { id: cvId, auth0_user_id: userId },
          select: { updated_at: true },
        }),
      () => data,
      also,
    );
    if (!written) {
      throw new ConflictException({
        message: 'The CV changed meanwhile. Try again.',
        code: 'CV_CHANGED_MEANWHILE',
      });
    }
  }

  /**
   * Updates a CV and leaves its `updated_at` as it is. The write names the
   * value read, so a save that landed in between is not rewound; when it
   * matches nothing, the CV is read once more and the write tried again.
   * Returns the row it wrote over, or null when it did not write.
   */
  private async keepingUpdatedAt<Row extends { updated_at: Date }>(
    userId: string,
    cvId: string,
    seen: Row,
    read: () => Promise<Row | null>,
    data: (row: Row) => Prisma.CvMetadataUpdateManyMutationInput,
    also: Prisma.CvMetadataWhereInput = {},
  ): Promise<Row | null> {
    let row: Row | null = seen;
    for (let attempt = 0; row && attempt < 2; attempt++) {
      const { count } = await this.prisma.cvMetadata.updateMany({
        where: {
          id: cvId,
          auth0_user_id: userId,
          updated_at: row.updated_at,
          ...also,
        },
        data: { ...data(row), updated_at: row.updated_at },
      });
      if (count > 0) return row;
      row = await read();
    }
    return null;
  }

  /**
   * What was rendered with the old photo goes: the thumbnail and, unless the
   * scope is the CVs following the profile photo, the exported PDF (row, then
   * file), and a finalized CV goes back to draft, as any change to it does.
   * The scope is one CV or everywhere (the CVs that had a photo of their own,
   * and any on a photo template), whatever the template, so no PDF with the
   * face survives a removal; or `followersOnly`, the CVs without a photo of
   * their own on a photo template, which lose only the thumbnail: a profile
   * change leaves their PDF and status alone. `updated_at` stays. The list
   * renders a new thumbnail for a CV without one; a render in flight is
   * dropped when it saves, because it only writes over the key it read. A
   * failed update throws, so the user can retry; a failed file delete only
   * logs.
   */
  private async clearRenders(
    userId: string,
    scope:
      { cvId: string } | { followersOnly: true } | { hadOwnPhoto: string[] },
  ): Promise<void> {
    const thumbnailOnly = 'followersOnly' in scope;
    const select = {
      id: true,
      status: true,
      status_before_archive: true,
      updated_at: true,
      thumbnail_storage_location_key: true,
      pdf_storage_location_key: true,
    } as const;
    const cvs = await this.prisma.cvMetadata.findMany({
      where: {
        auth0_user_id: userId,
        ...('cvId' in scope && { id: scope.cvId }),
        ...(thumbnailOnly && {
          template: { has_photo_spot: true },
          photo_storage_key: null,
        }),
        ...('hadOwnPhoto' in scope && {
          OR: [
            { id: { in: scope.hadOwnPhoto } },
            { template: { has_photo_spot: true } },
          ],
        }),
      },
      select,
    });
    for (const cv of cvs) {
      const cleared = await this.keepingUpdatedAt(
        userId,
        cv.id,
        cv,
        () =>
          this.prisma.cvMetadata.findFirst({
            where: { id: cv.id, auth0_user_id: userId },
            select,
          }),
        (row) => ({
          thumbnail_storage_location_key: null,
          ...(!thumbnailOnly && {
            pdf_storage_location_key: null,
            ...(row.status === 'FINALIZED' && { status: 'DRAFT' as const }),
            ...(row.status_before_archive === 'FINALIZED' && {
              status_before_archive: 'DRAFT' as const,
            }),
          }),
        }),
      );
      if (!cleared) {
        this.logger.warn(
          `Could not clear the renders of CV ${cv.id}: it kept changing`,
        );
        continue;
      }
      await this.deleteThumbnail(
        userId,
        cv.id,
        cleared.thumbnail_storage_location_key,
      );
      if (!thumbnailOnly) {
        await this.deleteFile(cleared.pdf_storage_location_key);
      }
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
