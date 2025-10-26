import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module';
import { TemplatesService } from '../templates.service';
import { PrismaService } from '../../database/prisma.service';

/**
 * Script to generate thumbnails for all existing templates
 *
 * Usage:
 *   npm run generate:thumbnails              # Generate only for templates without thumbnails
 *   npm run regenerate:thumbnails            # Regenerate all thumbnails (force)
 *
 * Or with ts-node:
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/generate-all-thumbnails.ts
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/generate-all-thumbnails.ts --force
 */

// Simple console logger for the script
const log = {
  info: (message: string) => console.log(`[INFO] ${message}`),
  error: (message: string, stack?: string) => {
    console.error(`[ERROR] ${message}`);
    if (stack) console.error(stack);
  },
  warn: (message: string) => console.warn(`[WARN] ${message}`),
};

async function generateAllThumbnails() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'], // Only show errors and warnings from NestJS
  });
  const templatesService = app.get(TemplatesService);
  const prismaService = app.get(PrismaService);

  // Check for --force flag
  const forceRegenerate = process.argv.includes('--force');

  try {
    if (forceRegenerate) {
      log.info(
        '🔄 Starting FORCED thumbnail regeneration for all templates...',
      );
    } else {
      log.info(
        'Starting thumbnail generation for templates without thumbnails...',
      );
    }

    // Fetch all templates
    const templates = await prismaService.template.findMany({
      select: {
        id: true,
        name: true,
        preview_image_url: true,
      },
      orderBy: {
        created_at: 'asc',
      },
    });

    log.info(`Found ${templates.length} templates`);

    let successCount = 0;
    let errorCount = 0;
    let skippedCount = 0;

    for (const template of templates) {
      try {
        // Check if thumbnail already exists (skip if not forcing)
        if (template.preview_image_url && !forceRegenerate) {
          log.info(
            `⏭️  Skipping ${template.name} (${template.id}) - thumbnail already exists`,
          );
          skippedCount++;
          continue;
        }

        const action = template.preview_image_url
          ? 'Regenerating'
          : 'Generating';
        log.info(
          `🔄 ${action} thumbnail for: ${template.name} (${template.id})`,
        );

        await templatesService.generateAndUploadThumbnail(template.id);

        log.info(
          `✅ Successfully ${action.toLowerCase()}d thumbnail for: ${template.name}`,
        );
        successCount++;

        // Add a small delay to avoid overwhelming the system
        await new Promise((resolve) => setTimeout(resolve, 1000));
      } catch (error) {
        log.error(
          `❌ Failed to generate thumbnail for ${template.name} (${template.id}): ${error instanceof Error ? error.message : 'Unknown error'}`,
        );
        if (error instanceof Error && error.stack) {
          log.error('Stack trace:', error.stack);
        }
        errorCount++;
      }
    }

    log.info('\n=== Thumbnail Generation Summary ===');
    log.info(
      `Mode: ${forceRegenerate ? 'FORCE REGENERATE' : 'Generate Missing'}`,
    );
    log.info(`Total templates: ${templates.length}`);
    log.info(`✅ Successfully generated: ${successCount}`);
    if (!forceRegenerate) {
      log.info(`⏭️  Skipped (already exists): ${skippedCount}`);
    }
    log.info(`❌ Failed: ${errorCount}`);
    log.info('====================================\n');

    if (errorCount > 0) {
      log.warn(
        `⚠️  ${errorCount} thumbnail(s) failed to generate. Check logs above for details.`,
      );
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
generateAllThumbnails()
  .then(() => {
    console.log('\n✅ Script completed successfully');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Script failed:', error);
    process.exit(1);
  });
