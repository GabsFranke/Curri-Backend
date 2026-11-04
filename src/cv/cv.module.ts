import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/storage.module';

import { TemplatesService } from './templates.service';
import { TemplatesController } from './templates.controller';
import { TemplateStylesController } from './template-styles.controller';
import { TemplateRepository } from './repositories/template.repository';
import { PdfGenerationService } from './pdf-generation.service';
import { BrowserPoolService } from './browser-pool.service';
import { StyleGenerationService } from './style-generation.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { ThumbnailDebounceService } from './thumbnail-debounce.service';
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
import { TemplateLayoutService } from './template-layout.service';
import { AutoFixService } from './auto-fix.service';
import { SectionValidationService } from './section-validation.service';
import { TemplateSectionService } from './template-section.service';
import { CssValidationService } from './css-validation.service';
import { TemplateCssService } from './template-css.service';
import { TemplateCompositionService } from './template-composition.service';
import { TemplateCheckService } from './template-check.service';
import { ThumbnailController } from './thumbnail.controller';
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
    CvController,
    ApplicationsController,
    CvApplicationController,
    ThumbnailController,
  ],
  providers: [
    TemplatesService,
    TemplateRepository,
    BrowserPoolService,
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
    TemplateLayoutService,
    AutoFixService,
    SectionValidationService,
    TemplateSectionService,
    CssValidationService,
    TemplateCssService,
    TemplateCompositionService,
    TemplateCheckService,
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
    TemplateLayoutService,
    AutoFixService,
    SectionValidationService,
    TemplateSectionService,
    CssValidationService,
    TemplateCssService,
    TemplateCompositionService,
    TemplateCheckService,
  ], // Export services if other modules need them
})
export class CvModule {}
