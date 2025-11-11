import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { LoggerService } from 'src/logger/logger.service';
import { CvService } from 'src/cv/cv.service';

@Injectable()
export class CvThumbnailTriggerService {
  constructor(
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/cv-thumbnail-trigger');
  }

  /**
   * Trigger CV thumbnail generation after agent completes
   * Uses cooldown check to avoid excessive generation
   */
  triggerCvThumbnailGeneration(
    authUserId: string,
    initialState: Record<string, unknown>,
    createdCvIds: Set<string>,
  ): void {
    try {
      // First, check for CVs created during execution
      if (createdCvIds.size > 0) {
        this.logger.log(
          `Triggering thumbnail generation for ${createdCvIds.size} newly created CV(s)`,
        );
        for (const cvId of createdCvIds) {
          this.logger.log(
            `Triggering thumbnail generation for newly created CV ${cvId}`,
          );
          this.cvService.generateCvThumbnailIfNeeded(authUserId, cvId);
        }
        return;
      }

      // Fallback: Extract cvId from initial state context if present
      const stateWithContext = initialState as { context?: { cv_id?: string } };
      const cvId = stateWithContext.context?.cv_id;

      if (cvId) {
        this.logger.log(
          `Triggering thumbnail generation for edited CV ${cvId} after agent completion`,
        );
        this.cvService.generateCvThumbnailIfNeeded(authUserId, cvId);
      }
    } catch (error) {
      this.logger.error(
        `Failed to trigger thumbnail generation: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
