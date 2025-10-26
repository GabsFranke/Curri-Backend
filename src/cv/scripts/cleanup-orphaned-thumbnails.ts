import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { ThumbnailCleanupService } from '../thumbnail-cleanup.service';

/**
 * Script to clean up orphaned thumbnail files in storage
 *
 * Orphaned thumbnails can occur when:
 * - Template deletion fails after thumbnail upload
 * - Thumbnail generation errors leave partial files
 * - Manual database operations bypass cleanup
 *
 * Usage:
 *   npm run cleanup:thumbnails              # Dry run (list orphans)
 *   npm run cleanup:thumbnails --delete     # Actually delete orphans
 *
 * Or with ts-node:
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/cleanup-orphaned-thumbnails.ts
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/cleanup-orphaned-thumbnails.ts --delete
 */

const log = {
  info: (message: string) => console.log(`[INFO] ${message}`),
  error: (message: string, stack?: string) => {
    console.error(`[ERROR] ${message}`);
    if (stack) console.error(stack);
  },
  warn: (message: string) => console.warn(`[WARN] ${message}`),
};

async function cleanupOrphanedThumbnails() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const cleanupService = app.get(ThumbnailCleanupService);

  const shouldDelete = process.argv.includes('--delete');

  try {
    if (shouldDelete) {
      log.info('🗑️  Starting orphaned thumbnail DELETION...');
    } else {
      log.info('🔍 Starting orphaned thumbnail detection (DRY RUN)...');
      log.info('   Use --delete flag to actually remove orphaned files');
    }

    // Run cleanup
    const result =
      await cleanupService.cleanupOrphanedThumbnails(!shouldDelete);

    if (result.totalOrphaned === 0) {
      log.info('✅ No orphaned thumbnails found!');
      return;
    }

    log.info(`\n📋 Found ${result.totalOrphaned} orphaned thumbnail(s):`);
    result.orphanedUrls.forEach((url, index) => {
      log.info(`   ${index + 1}. ${url}`);
    });

    if (!shouldDelete) {
      log.info('\n💡 Run with --delete flag to remove these files');
      return;
    }

    // Show deletion results
    log.info('\n=== Cleanup Summary ===');
    log.info(`Total orphaned: ${result.totalOrphaned}`);
    log.info(`✅ Successfully deleted: ${result.successfullyDeleted}`);
    log.info(`❌ Failed to delete: ${result.failedToDelete}`);
    log.info('=======================\n');

    if (result.errors.length > 0) {
      log.warn('\nErrors encountered:');
      result.errors.forEach((err) => {
        log.error(`   ${err.url}: ${err.error}`);
      });
    }
  } catch (error) {
    log.error(
      `Fatal error: ${error instanceof Error ? error.message : 'Unknown error'}`,
    );
    if (error instanceof Error && error.stack) {
      log.error('Stack trace:', error.stack);
    }
    throw error;
  } finally {
    await app.close();
  }
}

// Run the script
cleanupOrphanedThumbnails()
  .then(() => {
    console.log('\n✅ Script completed successfully');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Script failed:', error);
    process.exit(1);
  });
