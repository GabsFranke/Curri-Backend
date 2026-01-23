import { Injectable, Inject, forwardRef, OnModuleDestroy } from '@nestjs/common';
import { LoggerService } from '../logger/logger.service';
import { CvService } from './cv.service';
import { TemplatesService } from './templates.service';

interface DebounceEntry {
  timeoutHandle: NodeJS.Timeout;
  resourceType: 'cv' | 'template';
  lastModifiedAt: number;
}

@Injectable()
export class ThumbnailDebounceService implements OnModuleDestroy {
  private readonly debounceMap = new Map<string, DebounceEntry>();
  private readonly DEBOUNCE_DELAY_MS = 2 * 60 * 1000; // 2 minutes
  private diagnosticInterval: NodeJS.Timeout;

  constructor(
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
    @Inject(forwardRef(() => TemplatesService))
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv/thumbnail-debounce');
    
    // Diagnostic: Log pending generations every 30 seconds
    this.diagnosticInterval = setInterval(() => {
      if (this.debounceMap.size > 0) {
        const pending = this.getPendingGenerations();
        this.logger.debug(
          `[DIAGNOSTIC] ${pending.length} pending thumbnail generations: ${JSON.stringify(pending.map(p => ({ id: p.resourceId.substring(0, 8), type: p.resourceType, remaining: Math.floor(p.timeRemaining / 1000) + 's' })))}`,
        );
      }
    }, 30000);
  }

  onModuleDestroy() {
    // Clean up interval on module destruction
    if (this.diagnosticInterval) {
      clearInterval(this.diagnosticInterval);
    }
    this.clearAll();
  }

  /**
   * Schedule thumbnail generation for a CV with debouncing
   * Cancels any pending generation and schedules a new one
   */
  scheduleCvThumbnailGeneration(auth0UserId: string, cvId: string): void {
    this.scheduleGeneration(cvId, 'cv', async () => {
      this.logger.log(
        `Executing debounced CV thumbnail generation for CV ${cvId}`,
      );
      await this.cvService.generateCvThumbnail(auth0UserId, cvId);
    });
  }

  /**
   * Schedule thumbnail generation for a Template with debouncing
   * Cancels any pending generation and schedules a new one
   */
  scheduleTemplateThumbnailGeneration(templateId: string): void {
    this.scheduleGeneration(templateId, 'template', async () => {
      this.logger.log(
        `Executing debounced template thumbnail generation for template ${templateId}`,
      );
      await this.templatesService.generateAndUploadThumbnail(templateId);
    });
  }

  /**
   * Core debouncing logic - cancels existing timeout and schedules new one
   */
  private scheduleGeneration(
    resourceId: string,
    resourceType: 'cv' | 'template',
    generationFn: () => Promise<void>,
  ): void {
    // Cancel existing timeout if present
    const existing = this.debounceMap.get(resourceId);
    if (existing) {
      clearTimeout(existing.timeoutHandle);
      this.logger.debug(
        `Cancelled pending ${resourceType} thumbnail generation for ${resourceId}`,
      );
    }

    // Schedule new generation
    const timeoutHandle = setTimeout(() => {
      try {
        this.logger.log(
          `Debounce period elapsed for ${resourceType} ${resourceId}, generating thumbnail...`,
        );

        // Execute generation (fire and forget)
        generationFn()
          .then(() => {
            this.logger.log(
              `Successfully generated thumbnail for ${resourceType} ${resourceId}`,
            );
          })
          .catch((error) => {
            this.logger.error(
              `Failed to generate thumbnail for ${resourceType} ${resourceId}: ${
                error instanceof Error ? error.message : String(error)
              }`,
              error instanceof Error ? error.stack : undefined,
            );
          })
          .finally(() => {
            // Clean up from map after generation completes
            this.debounceMap.delete(resourceId);
          });
      } catch (error) {
        this.logger.error(
          `Timeout callback error for ${resourceType} ${resourceId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
          error instanceof Error ? error.stack : undefined,
        );
        // Clean up on error
        this.debounceMap.delete(resourceId);
      }
    }, this.DEBOUNCE_DELAY_MS);

    // Store the new timeout
    this.debounceMap.set(resourceId, {
      timeoutHandle,
      resourceType,
      lastModifiedAt: Date.now(),
    });

    this.logger.debug(
      `Scheduled ${resourceType} thumbnail generation for ${resourceId} in ${this.DEBOUNCE_DELAY_MS / 1000}s`,
    );
  }

  /**
   * Cancel pending thumbnail generation for a resource
   */
  cancelPendingGeneration(resourceId: string): void {
    const existing = this.debounceMap.get(resourceId);
    if (existing) {
      clearTimeout(existing.timeoutHandle);
      this.debounceMap.delete(resourceId);
      this.logger.debug(
        `Cancelled pending ${existing.resourceType} thumbnail generation for ${resourceId}`,
      );
    }
  }

  /**
   * Get status of pending generations (for debugging)
   */
  getPendingGenerations(): Array<{
    resourceId: string;
    resourceType: 'cv' | 'template';
    scheduledAt: number;
    timeRemaining: number;
  }> {
    const now = Date.now();
    const pending = Array.from(this.debounceMap.entries()).map(
      ([resourceId, entry]) => ({
        resourceId,
        resourceType: entry.resourceType,
        scheduledAt: entry.lastModifiedAt,
        timeRemaining: Math.max(
          0,
          this.DEBOUNCE_DELAY_MS - (now - entry.lastModifiedAt),
        ),
      }),
    );
    
    this.logger.debug(
      `getPendingGenerations called: ${pending.length} pending, map size: ${this.debounceMap.size}`,
    );
    
    return pending;
  }

  /**
   * Clear all pending generations (for testing/cleanup)
   */
  clearAll(): void {
    for (const entry of this.debounceMap.values()) {
      clearTimeout(entry.timeoutHandle);
    }
    this.debounceMap.clear();
    this.logger.debug('Cleared all pending thumbnail generations');
  }

  /**
   * Get service status
   */
  getStatus(): {
    pendingCount: number;
    cvCount: number;
    templateCount: number;
  } {
    const entries = Array.from(this.debounceMap.values());
    return {
      pendingCount: entries.length,
      cvCount: entries.filter((e) => e.resourceType === 'cv').length,
      templateCount: entries.filter((e) => e.resourceType === 'template')
        .length,
    };
  }
}
