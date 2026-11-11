import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/storage.module';

import { TemplatesService } from './templates.service';
import { TemplatesController } from './templates.controller';
import { TemplateStylesController } from './template-styles.controller';
import { PublicTemplatesController } from './public-templates.controller';
import { PublicTemplatesService } from './public-templates.service';
import { SceneRuntimeController } from './scene-runtime.controller';
import { TemplateRepository } from './repositories/template.repository';
import { PdfGenerationService } from './pdf-generation.service';
import { BrowserPoolService } from './browser-pool.service';
import { SceneBakeService } from './scene-bake.service';
import { StyleGenerationService } from './style-generation.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';
import { TEMPLATE_IMAGE_QUEUE } from './template-thumbnail.store';
import { CvService } from './cv.service';
import { CvController } from './cv.controller';
import { ApplicationsService } from './applications.service';
import { ApplicationsController } from './applications.controller';
import { CvApplicationController } from './cv-application.controller';
import { PrismaService } from '../database/prisma.service'; // Import PrismaService if not provided by DatabaseModule
import { TemplatePreviewService } from './template-preview.service';
import { HandlebarsService } from './handlebars.service';
import { ThumbnailCleanupService } from './thumbnail-cleanup.service';
import { ScheduledCleanupService } from './scheduled-cleanup.service';
import { LayoutValidationService } from './layout-validation.service';
import { CssValidationService } from './css-validation.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateCheckService } from './template-check.service';
import { TemplateWriteService } from './template-write.service';
import { ThumbnailController } from './thumbnail.controller';
import {
  CvPhotoController,
  UserPhotoController,
} from './user-photo.controller';
import { UserPhotoService } from './user-photo.service';
import { CvFacetBackfillService } from './cv-facet-backfill.service';
import { CvBulkService } from './cv-bulk.service';
import { CvLineRewriteService } from './cv-line-rewrite.service';
import { BillingModule } from '../billing/billing.module';
import { LlmProxyModule } from '../llm-proxy/llm-proxy.module';

import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [
    ConfigModule,
    StorageModule, // To access StorageService via its exported token
    // DatabaseModule, // Only if PrismaService is scoped and exported by DatabaseModule
    LoggerModule,
    BillingModule,
    LlmProxyModule,
  ],
  controllers: [
    TemplatesController,
    TemplateStylesController,
    PublicTemplatesController,
    SceneRuntimeController,
    CvController,
    ApplicationsController,
    CvApplicationController,
    ThumbnailController,
    UserPhotoController,
    CvPhotoController,
  ],
  providers: [
    TemplatesService,
    PublicTemplatesService,
    { provide: TEMPLATE_IMAGE_QUEUE, useExisting: ThumbnailDebounceService },
    TemplateRepository,
    BrowserPoolService,
    SceneBakeService,
    PdfGenerationService,
    StyleGenerationService,
    ThumbnailGenerationService,
    ThumbnailDebounceService,
    CvService,
    CvBulkService,
    CvLineRewriteService,
    ApplicationsService,
    TemplatePreviewService,
    HandlebarsService,
    ThumbnailCleanupService,
    ScheduledCleanupService,
    LayoutValidationService,
    CssValidationService,
    TemplateCompositionService,
    TemplateCheckService,
    TemplateWriteService,
    UserPhotoService,
    CvFacetBackfillService,
    PrismaService, // Provide PrismaService directly if not using DatabaseModule for it here
  ],
  exports: [
    CvService,
    TemplatesService,
    StyleGenerationService,
    TemplatePreviewService,
    HandlebarsService,
    ThumbnailCleanupService,
    ThumbnailGenerationService,
    ThumbnailDebounceService,
    LayoutValidationService,
    CssValidationService,
    TemplateCompositionService,
    TemplateCheckService,
    TemplateWriteService,
    UserPhotoService,
  ], // Export services if other modules need them
})
export class CvModule {}
