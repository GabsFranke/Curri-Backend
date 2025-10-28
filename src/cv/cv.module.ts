import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { StorageModule } from '../storage/storage.module';

import { TemplatesService } from './templates.service';
import { TemplatesController } from './templates.controller';
import { TemplateStylesController } from './template-styles.controller';
import { TemplateRepository } from './repositories/template.repository';
import { PdfGenerationService } from './pdf-generation.service';
import { StyleGenerationService } from './style-generation.service';
import { ThumbnailGenerationService } from './thumbnail-generation.service';
import { CvService } from './cv.service';
import { CvController } from './cv.controller';
import { CvApplicationService } from './cv-application.service';
import { CvApplicationController } from './cv-application.controller';
import { PrismaService } from '../database/prisma.service'; // Import PrismaService if not provided by DatabaseModule
import { TemplatePreviewService } from './template-preview.service';
import { TemplateValidationService } from './template-validation.service';
import { HandlebarsService } from './handlebars.service';
import { ThumbnailCleanupService } from './thumbnail-cleanup.service';
import { ScheduledCleanupService } from './scheduled-cleanup.service';

import { LoggerModule } from 'src/logger/logger.module';

@Module({
  imports: [
    ConfigModule,
    StorageModule, // To access StorageService via its exported token
    // DatabaseModule, // Only if PrismaService is scoped and exported by DatabaseModule
    LoggerModule,
  ],
  controllers: [
    TemplatesController,
    TemplateStylesController,
    CvController,
    CvApplicationController,
  ],
  providers: [
    TemplatesService,
    TemplateRepository,
    PdfGenerationService,
    StyleGenerationService,
    ThumbnailGenerationService,
    CvService,
    CvApplicationService,
    TemplatePreviewService,
    TemplateValidationService,
    HandlebarsService,
    ThumbnailCleanupService,
    ScheduledCleanupService,
    PrismaService, // Provide PrismaService directly if not using DatabaseModule for it here
  ],
  exports: [
    CvService,
    TemplatesService,
    StyleGenerationService,
    TemplatePreviewService,
    TemplateValidationService,
    HandlebarsService,
    ThumbnailCleanupService,
    ThumbnailGenerationService,
  ], // Export services if other modules need them
})
export class CvModule {}
