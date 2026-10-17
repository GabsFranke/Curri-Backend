import { Injectable } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';

@Injectable()
export class CvThumbnailTriggerService {
  constructor(
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Trigger CV thumbnail generation after agent completes
   * Uses debouncing to avoid excessive generation
   */
  triggerCvThumbnailGeneration(
    authUserId: string,
    initialState: Record<string, unknown>,
    touchedCvIds: Set<string>,
  ): void {
    try {
      const cvIds = new Set(touchedCvIds);

      // A run that edits the CV it was opened on may never surface it through a
      // tool result, so fold in the CV the session started with.
      const contextCvId = (initialState as { context?: { cvId?: string } })
        .context?.cvId;
      if (contextCvId) {
        cvIds.add(contextCvId);
      }

      if (cvIds.size === 0) {
        return;
      }

      this.logger.log(
        `Scheduling thumbnail generation for ${cvIds.size} CV(s) after agent completion`,
      );
      for (const cvId of cvIds) {
        this.thumbnailDebounceService.scheduleCvThumbnailGeneration(
          authUserId,
          cvId,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to schedule thumbnail generation: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
