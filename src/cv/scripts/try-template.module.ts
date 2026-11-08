import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from '../../database/database.module';
import { LoggerModule } from '../../logger/logger.module';
import { StorageModule } from '../../storage/storage.module';
import { BrowserPoolService } from '../browser-pool.service';
import { SceneBakeService } from '../scene-bake.service';
import { CssValidationService } from '../css-validation.service';
import { HandlebarsService } from '../handlebars.service';
import { LayoutValidationService } from '../layout-validation.service';
import { PdfGenerationService } from '../pdf-generation.service';
import { TemplateRepository } from '../repositories/template.repository';
import { StyleGenerationService } from '../style-generation.service';
import { TemplateCheckService } from '../template-check.service';
import { TemplateCompositionService } from '../template-composition.service';
import { TemplatePreviewService } from '../template-preview.service';
import { TEMPLATE_IMAGE_QUEUE } from '../template-thumbnail.store';
import { TemplateWriteService } from '../template-write.service';
import { TemplatesService } from '../templates.service';
import { ThumbnailDebounceService } from '../thumbnail-debounce.service';
import { ThumbnailGenerationService } from '../thumbnail-generation.service';
import { UserPhotoService } from '../user-photo.service';

// Only what a try needs, never AppModule: no scheduler or background job
// starts. The card and page images are not wanted here, and the real debounce
// service would hold a timer that keeps the process alive, so no-ops stand in.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    LoggerModule,
    StorageModule,
  ],
  providers: [
    BrowserPoolService,
    CssValidationService,
    HandlebarsService,
    LayoutValidationService,
    PdfGenerationService,
    SceneBakeService,
    StyleGenerationService,
    TemplateCheckService,
    TemplateCompositionService,
    TemplatePreviewService,
    TemplateRepository,
    TemplatesService,
    TemplateWriteService,
    ThumbnailGenerationService,
    UserPhotoService,
    {
      provide: ThumbnailDebounceService,
      useValue: { scheduleTemplateThumbnailGeneration: () => undefined },
    },
    {
      provide: TEMPLATE_IMAGE_QUEUE,
      useValue: { queueTemplateImages: () => undefined },
    },
  ],
})
export class TryTemplateModule {}
