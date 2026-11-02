import { Inject, Injectable } from '@nestjs/common';
import type { BackendProtocolV2 } from 'deepagents';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { TokenUsage } from '../../billing/dto/token-usage.dto';
import { PrismaService } from '../../database/prisma.service';
import { TemplateLayoutService } from '../../cv/template-layout.service';
import { TemplateSectionService } from '../../cv/template-section.service';
import { TemplateCssService } from '../../cv/template-css.service';
import { TemplatePreviewService } from '../../cv/template-preview.service';
import { ThumbnailDebounceService } from '../../cv/thumbnail-debounce.service';
import { RequirementExtractorService } from '../../jobs/shared/extraction/requirement-extractor.service';
import { PdfProcessingService } from '../../common/services/pdf-processing.service';
import { STORAGE_SERVICE } from '../../storage/storage.service.interface';
import type { StorageService } from '../../storage/storage.service.interface';
import { LoggerService } from '../../logger/logger.service';
import { CvOperationQueueService } from '../services/cv-operation-queue.service';
import { UiActionDto } from '../dto/ui-action.dto';
import { TemplateBackend } from './backends/template.backend';
import { UploadsBackend } from './backends/uploads.backend';
import { createAnalyzeJobTool } from './tools/analyze-job.tool';
import { createGetJobTool } from './tools/get-job.tool';

/** Builds Curri's per-run resources: the template and upload files, get_job and analyze_job. */
@Injectable()
export class CurriResourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly layoutService: TemplateLayoutService,
    private readonly sectionService: TemplateSectionService,
    private readonly cssService: TemplateCssService,
    private readonly previewService: TemplatePreviewService,
    private readonly thumbnails: ThumbnailDebounceService,
    private readonly extractor: RequirementExtractorService,
    private readonly pdf: PdfProcessingService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly logger: LoggerService,
    private readonly operationQueue: CvOperationQueueService,
  ) {}

  templateBackend(opts: {
    userId: string;
    emitUiAction?: (action: UiActionDto) => void;
  }): BackendProtocolV2 {
    return new TemplateBackend(
      {
        prisma: this.prisma,
        layoutService: this.layoutService,
        sectionService: this.sectionService,
        cssService: this.cssService,
        previewService: this.previewService,
        thumbnails: this.thumbnails,
        queue: this.operationQueue,
        logger: this.logger,
      },
      opts,
    );
  }

  uploadsBackend(opts: {
    userId: string;
    sessionId: string;
  }): BackendProtocolV2 {
    return new UploadsBackend(
      {
        prisma: this.prisma,
        storage: this.storage,
        pdf: this.pdf,
        logger: this.logger,
      },
      opts,
    );
  }

  getJobTool(opts: { userId: string }): StructuredToolInterface {
    return createGetJobTool({ prisma: this.prisma, userId: opts.userId });
  }

  analyzeJobTool(opts: {
    userId: string;
    onUsage?: (usage: TokenUsage) => void | Promise<void>;
  }): StructuredToolInterface {
    return createAnalyzeJobTool({
      extractor: this.extractor,
      onUsage: opts.onUsage,
    });
  }
}
