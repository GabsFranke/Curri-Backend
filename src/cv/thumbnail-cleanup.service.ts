import { Injectable, Inject } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { StorageService } from '../storage/storage.service.interface';
import { STORAGE_SERVICE } from '../storage/storage.service.interface';
import { LoggerService } from '../logger/logger.service';
import { cvThumbnailGeneratedAt } from './cv-thumbnail.store';
import {
  pageKeysOf,
  templateImageGeneratedAt,
} from './template-thumbnail.store';

/** A thumbnail file this young may be uploaded but not saved on its CV or template yet: kept. */
const RECENT_THUMBNAIL_MS = 24 * 60 * 60 * 1000;

export interface CleanupResult {
  totalOrphaned: number;
  successfullyDeleted: number;
  failedToDelete: number;
  orphanedUrls: string[];
  errors: Array<{ url: string; error: string }>;
}

@Injectable()
export class ThumbnailCleanupService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_SERVICE) private readonly storageService: StorageService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Find orphaned thumbnail files in storage
   * @returns Array of orphaned thumbnail URLs
   */
  async findOrphanedThumbnails(): Promise<string[]> {
    this.logger.log('Scanning for orphaned thumbnails...');

    // Fetch all valid thumbnail URLs from database
    const templates = await this.prisma.template.findMany({
      select: {
        preview_image_url: true,
        preview_pages: true,
      },
    });

    // The card images and the page images of the large preview
    const validThumbnailUrls = new Set(
      templates
        .flatMap((t) => [t.preview_image_url, ...pageKeysOf(t.preview_pages)])
        .filter((url): url is string => url !== null),
    );

    this.logger.log(
      `Found ${templates.length} templates with ${validThumbnailUrls.size} valid thumbnails`,
    );

    // CV thumbnails live under thumbnails/ too: the ones CVs point to are valid
    const cvs = await this.prisma.cvMetadata.findMany({
      where: { thumbnail_storage_location_key: { not: null } },
      select: { thumbnail_storage_location_key: true },
    });
    for (const cv of cvs) {
      if (cv.thumbnail_storage_location_key) {
        validThumbnailUrls.add(cv.thumbnail_storage_location_key);
      }
    }
    this.logger.log(`Found ${cvs.length} CVs with a thumbnail`);

    // List all files in thumbnails directory
    const allThumbnails = await this.storageService.listFiles('thumbnails/');
    this.logger.log(`Found ${allThumbnails.length} thumbnail files in storage`);

    // Find orphaned thumbnails (not a file generated in the last day, whose
    // CV may not point to it yet)
    const now = Date.now();
    const orphanedThumbnails = allThumbnails.filter((fileUrl) => {
      if (validThumbnailUrls.has(fileUrl)) {
        return false;
      }
      const generatedAt =
        cvThumbnailGeneratedAt(fileUrl) ?? templateImageGeneratedAt(fileUrl);
      return generatedAt === null || now - generatedAt > RECENT_THUMBNAIL_MS;
    });

    this.logger.log(
      `Identified ${orphanedThumbnails.length} orphaned thumbnails`,
    );
    return orphanedThumbnails;
  }

  /**
   * Delete orphaned thumbnail files from storage
   * @param dryRun If true, only identify orphans without deleting
   * @returns Cleanup result with statistics
   */
  async cleanupOrphanedThumbnails(dryRun = false): Promise<CleanupResult> {
    const orphanedThumbnails = await this.findOrphanedThumbnails();

    const result: CleanupResult = {
      totalOrphaned: orphanedThumbnails.length,
      successfullyDeleted: 0,
      failedToDelete: 0,
      orphanedUrls: orphanedThumbnails,
      errors: [],
    };

    if (orphanedThumbnails.length === 0) {
      this.logger.log('No orphaned thumbnails found');
      return result;
    }

    if (dryRun) {
      this.logger.log(
        `Dry run: Would delete ${orphanedThumbnails.length} orphaned thumbnails`,
      );
      return result;
    }

    this.logger.log(
      `Deleting ${orphanedThumbnails.length} orphaned thumbnails...`,
    );

    for (const thumbnailUrl of orphanedThumbnails) {
      try {
        const thumbnailPath = this.storageService.getPathFromUrl(thumbnailUrl);
        await this.storageService.delete(thumbnailPath);
        result.successfullyDeleted++;
        this.logger.debug(`Deleted orphaned thumbnail: ${thumbnailUrl}`);
      } catch (error) {
        result.failedToDelete++;
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        result.errors.push({ url: thumbnailUrl, error: errorMessage });
        this.logger.warn(
          `Failed to delete orphaned thumbnail ${thumbnailUrl}: ${errorMessage}`,
        );
      }
    }

    this.logger.log(
      `Cleanup complete: ${result.successfullyDeleted} deleted, ${result.failedToDelete} failed`,
    );
    return result;
  }

  /**
   * Get statistics about thumbnail storage
   */
  async getThumbnailStats(): Promise<{
    totalTemplates: number;
    templatesWithThumbnails: number;
    totalStorageFiles: number;
    orphanedFiles: number;
  }> {
    const templates = await this.prisma.template.findMany({
      select: {
        preview_image_url: true,
      },
    });

    const templatesWithThumbnails = templates.filter(
      (t) => t.preview_image_url !== null,
    ).length;

    const allThumbnails = await this.storageService.listFiles('thumbnails/');
    const orphanedThumbnails = await this.findOrphanedThumbnails();

    return {
      totalTemplates: templates.length,
      templatesWithThumbnails,
      totalStorageFiles: allThumbnails.length,
      orphanedFiles: orphanedThumbnails.length,
    };
  }
}
