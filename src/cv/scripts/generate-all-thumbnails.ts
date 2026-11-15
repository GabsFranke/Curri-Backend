import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from '../../database/database.module';
import { PrismaService } from '../../database/prisma.service';
import { LoggerModule } from '../../logger/logger.module';
import { StorageModule } from '../../storage/storage.module';
import { SITE_LANGUAGES } from '../../users/site-languages';
import { BrowserPoolService } from '../browser-pool.service';
import { CvService } from '../cv.service';
import { HandlebarsService } from '../handlebars.service';
import { PdfGenerationService } from '../pdf-generation.service';
import { TemplateRepository } from '../repositories/template.repository';
import {
  localizedPreviewOf,
  TEMPLATE_PAGE_IMAGE_COUNT,
} from '../template-thumbnail.store';
import { translationOf } from '../template-locale';
import { SceneBakeService } from '../scene-bake.service';
import { StyleGenerationService } from '../style-generation.service';
import { TemplateCompositionService } from '../template-composition.service';
import { TemplatePreviewService } from '../template-preview.service';
import { TEMPLATE_IMAGE_QUEUE } from '../template-thumbnail.store';
import { TemplatesService } from '../templates.service';
import { ThumbnailDebounceService } from '../thumbnail-debounce.service';
import { ThumbnailGenerationService } from '../thumbnail-generation.service';
import { UserPhotoService } from '../user-photo.service';
import { regenerateCvThumbnails } from './regenerate-cv-thumbnails';

// Only what the thumbnails need, never AppModule and never CvModule: this runs
// against production data, and booting the app would mark every running agent
// task as interrupted (TaskManagementService) and start the match sweeper, the
// backfills and the schedulers. CvModule is skipped too because it pulls in
// BillingModule and LlmProxyModule and starts ScheduledCleanupService and the
// facet backfill. Nothing here has a startup hook beyond PrismaService
// connecting; ThumbnailDebounceService only sets a debug-log timer, which its
// shutdown hook clears.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    LoggerModule,
    StorageModule,
  ],
  providers: [
    BrowserPoolService,
    CvService,
    HandlebarsService,
    PdfGenerationService,
    StyleGenerationService,
    TemplateCompositionService,
    TemplatePreviewService,
    TemplateRepository,
    // Without it TemplatesService renders 3D templates without their pictures
    SceneBakeService,
    TemplatesService,
    ThumbnailDebounceService,
    { provide: TEMPLATE_IMAGE_QUEUE, useExisting: ThumbnailDebounceService },
    ThumbnailGenerationService,
    UserPhotoService,
  ],
})
export class ThumbnailScriptModule {}

/**
 * Script to generate thumbnails for all existing templates
 *
 * Usage:
 *   npm run generate:thumbnails              # Only what is missing: a template's card and page images in English,
 *                                            # and in each site language it has a translation in (a
 *                                            # description or a persona) but no images in yet
 *   npm run regenerate:thumbnails            # Redraw every template's images, in every language (force)
 *   npm run regenerate:cv-thumbnails         # Regenerate the thumbnail of every CV
 *   npm run regenerate:cv-thumbnails -- --template-seed-key <key>
 *                                            # Only the CVs made on that seeded template
 *   npm run generate:thumbnails -- --locales es,de
 *                                            # Only those of the translated languages (all five
 *                                            # without the flag); English is drawn either way
 *   npm run generate:thumbnails -- --locales en
 *                                            # English only
 *   npm run generate:thumbnails -- --locales en --copy-from https://curri-ai.com
 *                                            # A seeded template's missing English images are
 *                                            # copied from that site's public template pages when
 *                                            # it has them, and drawn otherwise (the agents' sandboxes)
 *
 * CVs keep their own thumbnail, so run the --cvs mode after redesigning templates.
 * It changes nothing else on a CV, updated_at included.
 *
 * It boots only ThumbnailScriptModule (below), not the app, so it does not
 * touch agent tasks or start any scheduler. It uses the database in
 * DATABASE_URL and the storage in STORAGE_PROVIDER, and exits 1 if anything
 * failed.
 *
 * Or with ts-node:
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/generate-all-thumbnails.ts
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/generate-all-thumbnails.ts --force
 *   npx ts-node -r tsconfig-paths/register backend/src/cv/scripts/generate-all-thumbnails.ts --cvs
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

const CV_BATCH_SIZE = 20;
const CV_CONCURRENCY = 2;

/** Returns how many CVs failed. */
async function regenerateAllCvThumbnails(): Promise<number> {
  const app = await NestFactory.createApplicationContext(
    ThumbnailScriptModule,
    { logger: ['error', 'warn'] },
  );
  const cvService = app.get(CvService);
  const prismaService = app.get(PrismaService);

  try {
    const seedKeyIndex = process.argv.indexOf('--template-seed-key');
    const seedKey =
      seedKeyIndex === -1 ? undefined : process.argv[seedKeyIndex + 1];
    if (seedKeyIndex !== -1 && (!seedKey || seedKey.startsWith('--'))) {
      throw new Error('--template-seed-key needs a template seed key');
    }

    log.info(
      seedKey
        ? `Regenerating CV thumbnails for template ${seedKey}...`
        : 'Regenerating the thumbnail of every CV...',
    );

    const { done, failed } = await regenerateCvThumbnails({
      listBatch: (afterId) =>
        prismaService.cvMetadata.findMany({
          where: seedKey ? { template: { seed_key: seedKey } } : undefined,
          select: { id: true, auth0_user_id: true },
          orderBy: { id: 'asc' },
          take: CV_BATCH_SIZE,
          ...(afterId ? { cursor: { id: afterId }, skip: 1 } : {}),
        }),
      generate: async (cv) => {
        const result = await cvService.generateCvThumbnail(
          cv.auth0_user_id,
          cv.id,
        );
        if (!result.success) {
          throw result.error;
        }
        log.info(`Regenerated thumbnail of CV ${cv.id}`);
      },
      concurrency: CV_CONCURRENCY,
      onFailure: (cv, error) =>
        log.error(
          `Failed to regenerate thumbnail of CV ${cv.id}: ${error instanceof Error ? error.message : 'Unknown error'}`,
        ),
    });

    log.info(`CV thumbnails done: ${done}, failed: ${failed}`);
    if (seedKey && done + failed === 0) {
      log.warn(
        `No CV uses a template with seed key "${seedKey}", so nothing was regenerated. Check the key for typos.`,
      );
    }
    return failed;
  } finally {
    await app.close();
  }
}

/**
 * The translated languages to draw: those `--locales a,b` names (all of them
 * without the flag). English is always drawn, so `--locales en` is English
 * only. Anything but site languages throws, so a typo does not pass for "no
 * languages".
 */
export function parseLocalesArg(argv: string[]): string[] {
  const translated = SITE_LANGUAGES.filter((language) => language !== 'en');
  const index = argv.indexOf('--locales');
  if (index === -1) return [...translated];
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error('--locales needs languages, for example es,pt,fr,de,it');
  }
  const locales = [...new Set(value.split(',').map((l) => l.trim()))];
  const unknown = locales.filter(
    (locale) => !(SITE_LANGUAGES as readonly string[]).includes(locale),
  );
  if (unknown.length > 0) {
    throw new Error(
      `--locales: ${unknown.join(', ')} is not one of ${SITE_LANGUAGES.join(', ')}`,
    );
  }
  return locales.filter((locale) => locale !== 'en');
}

/** The site `--copy-from <url>` names (http or https, no trailing slash), or null without the flag. */
export function parseCopyFromArg(argv: string[]): string | null {
  const index = argv.indexOf('--copy-from');
  if (index === -1) return null;
  const value = argv[index + 1];
  if (!value || !/^https?:\/\/[^/\s]+/.test(value)) {
    throw new Error(
      '--copy-from needs a site, for example https://curri-ai.com',
    );
  }
  return value.replace(/\/+$/, '');
}

const MAX_COPIED_IMAGE_BYTES = 2 * 1024 * 1024;
const isWebp = (bytes: Buffer) =>
  bytes.length > 12 &&
  bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
  bytes.subarray(8, 12).toString('latin1') === 'WEBP';

/**
 * A seeded template's English card and page images as `site` serves them on its
 * public template pages (`/features/professional-templates/images/<key>/card.webp`,
 * `page-1.webp`, ...), or null when the site has no card for that key. Only WebP
 * files of a sane size count.
 */
export async function fetchSiteImages(
  site: string,
  seedKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ card: Buffer; pages: Buffer[] } | null> {
  const base = `${site}/features/professional-templates/images/${encodeURIComponent(seedKey)}`;
  const get = async (file: string): Promise<Buffer | null> => {
    try {
      const res = await fetchImpl(`${base}/${file}`);
      if (!res.ok) return null;
      const bytes = Buffer.from(await res.arrayBuffer());
      return bytes.length <= MAX_COPIED_IMAGE_BYTES && isWebp(bytes)
        ? bytes
        : null;
    } catch {
      return null;
    }
  };
  // All at once: each goes through the site and a redirect to storage
  const [card, ...found] = await Promise.all([
    get('card.webp'),
    ...Array.from({ length: TEMPLATE_PAGE_IMAGE_COUNT }, (_, i) =>
      get(`page-${i + 1}.webp`),
    ),
  ]);
  if (!card) return null;
  // The pages up to the first one missing
  const missing = found.indexOf(null);
  const pages = (missing === -1 ? found : found.slice(0, missing)) as Buffer[];
  return pages.length > 0 ? { card, pages } : null;
}

/**
 * Which of the asked locales to draw for a template: those it has a
 * translation in (a description or a persona) and, unless forcing, no card
 * and page images yet.
 */
export function localesToRender(
  template: {
    description_translations: unknown;
    sample_persona_translations: unknown;
    localized_previews: unknown;
  },
  locales: string[],
  force: boolean,
): string[] {
  return locales.filter((locale) => {
    const translated =
      translationOf(template.description_translations, locale) !== undefined ||
      translationOf(template.sample_persona_translations, locale) !== undefined;
    if (!translated) return false;
    const { card, pages } = localizedPreviewOf(
      template.localized_previews,
      locale,
    );
    return force || !card || pages.length === 0;
  });
}

/** Returns how many templates failed. */
async function generateAllThumbnails(): Promise<number> {
  const app = await NestFactory.createApplicationContext(
    ThumbnailScriptModule,
    { logger: ['error', 'warn'] }, // Only show errors and warnings from NestJS
  );
  const templatesService = app.get(TemplatesService);
  const templatePreviewService = app.get(TemplatePreviewService);
  const prismaService = app.get(PrismaService);

  // Check for --force flag
  const forceRegenerate = process.argv.includes('--force');
  const locales = parseLocalesArg(process.argv);
  const copyFrom = parseCopyFromArg(process.argv);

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
        seed_key: true,
        preview_image_url: true,
        preview_pages: true,
        description_translations: true,
        sample_persona_translations: true,
        localized_previews: true,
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
        const draw = localesToRender(template, locales, forceRegenerate);
        // Skip a template that has its card image and its page images (unless forcing).
        // One with a card but no page images is generated again.
        const hasEnglish =
          template.preview_image_url &&
          template.preview_pages !== null &&
          !forceRegenerate;
        if (hasEnglish && draw.length === 0) {
          skippedCount++;
          continue;
        }

        // A seeded template's English images copied from the site that already has them
        const copied =
          !hasEnglish && copyFrom && template.seed_key
            ? await fetchSiteImages(copyFrom, template.seed_key)
            : null;
        if (copied) {
          await templatesService.storeCardImage(template.id, copied.card);
          await templatesService.storePageImages(
            template.id,
            copied.pages,
            await templatesService.readPageImageKeys(template.id),
          );
          log.info(`📥 Copied the images of ${template.name} from ${copyFrom}`);
        } else if (!hasEnglish) {
          const action = template.preview_image_url
            ? 'Regenerating'
            : 'Generating';
          log.info(
            `🔄 ${action} thumbnail for: ${template.name} (${template.id})`,
          );

          await templatesService.generateAndUploadThumbnail(template.id);
          await templatePreviewService.generateAndStorePageImages(template.id);

          log.info(
            `✅ Successfully ${action.toLowerCase()}d thumbnail for: ${template.name}`,
          );
        }
        for (const locale of draw) {
          log.info(`🔄 Drawing ${locale} images for: ${template.name}`);
          await templatesService.generateAndUploadThumbnail(
            template.id,
            locale,
          );
          await templatePreviewService.generateAndStorePageImages(
            template.id,
            locale,
          );
        }
        successCount++;

        // A small delay after drawing, to avoid overwhelming the system; a copy draws nothing
        if (!copied) await new Promise((resolve) => setTimeout(resolve, 1000));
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
    return errorCount;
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

/** Runs the chosen mode and returns the exit code: 1 when anything failed. */
export async function runThumbnailScript(): Promise<number> {
  const failed = process.argv.includes('--cvs')
    ? await regenerateAllCvThumbnails()
    : await generateAllThumbnails();
  if (failed > 0) {
    console.error(`\n❌ Script finished with ${failed} failure(s)`);
    return 1;
  }
  console.log('\n✅ Script completed successfully');
  return 0;
}

// Only when run directly, so a spec can import the module and the function.
if (require.main === module) {
  runThumbnailScript()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error('\n❌ Script failed:', error);
      process.exit(1);
    });
}
