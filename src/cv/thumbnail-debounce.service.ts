import {
  Injectable,
  Inject,
  forwardRef,
  OnModuleDestroy,
} from '@nestjs/common';
import { LoggerService } from '../logger/logger.service';
import { CvService } from './cv.service';
import { TemplatesService } from './templates.service';

interface DebounceEntry {
  timeoutHandle: NodeJS.Timeout;
  resourceType: 'cv' | 'template';
  lastModifiedAt: number;
}

interface QueuedGeneration {
  resourceId: string;
  resourceType: 'cv' | 'template';
  run: () => Promise<void>;
  /** Queued by `ensureCvThumbnail` (none or an old one): a failure backs off. */
  ensured: boolean;
}

@Injectable()
export class ThumbnailDebounceService implements OnModuleDestroy {
  private readonly debounceMap = new Map<string, DebounceEntry>();
  private readonly DEBOUNCE_DELAY_MS = 2 * 60 * 1000; // 2 minutes
  private diagnosticInterval: NodeJS.Timeout;

  /**
   * Generations wait here and run one at a time: each launches Puppeteer, and
   * opening a gallery can ask for many thumbnails at once.
   */
  private readonly queue: QueuedGeneration[] = [];
  private readonly queuedIds = new Set<string>();
  private readonly runningIds = new Set<string>();
  private draining = false;
  /** Beyond this many waiting generations new ones are dropped (a later list asks again). */
  private readonly MAX_QUEUED = 500;
  /** When an ensured CV thumbnail failed: it is not ensured again for a while. */
  private readonly ensureFailedAt = new Map<string, number>();
  private readonly ENSURE_FAILURE_BACKOFF_MS = 30 * 60 * 1000; // 30 minutes

  constructor(
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
    @Inject(forwardRef(() => TemplatesService))
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    // Diagnostic: Log pending generations every 30 seconds
    this.diagnosticInterval = setInterval(() => {
      if (this.debounceMap.size > 0) {
        const pending = this.getPendingGenerations();
        this.logger.debug(
          `[DIAGNOSTIC] ${pending.length} pending thumbnail generations: ${JSON.stringify(pending.map((p) => ({ id: p.resourceId.substring(0, 8), type: p.resourceType, remaining: Math.floor(p.timeRemaining / 1000) + 's' })))}`,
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
    this.scheduleGeneration(cvId, 'cv', () =>
      this.generateCvThumbnail(auth0UserId, cvId),
    );
  }

  /**
   * Generates a CV's thumbnail soon, without the 2-minute wait, unless one is
   * already scheduled, queued or running for it, or an ensured one failed in
   * the last 30 minutes. For CVs that have no thumbnail or an old one: the CV
   * list asks for them, which also repairs timers lost to a restart.
   */
  ensureCvThumbnail(auth0UserId: string, cvId: string): void {
    if (
      this.debounceMap.has(cvId) ||
      this.queuedIds.has(cvId) ||
      this.runningIds.has(cvId)
    ) {
      return;
    }
    const failedAt = this.ensureFailedAt.get(cvId);
    if (failedAt !== undefined) {
      if (Date.now() - failedAt < this.ENSURE_FAILURE_BACKOFF_MS) {
        return;
      }
      this.ensureFailedAt.delete(cvId);
    }
    this.enqueue({
      resourceId: cvId,
      resourceType: 'cv',
      run: () => this.generateCvThumbnail(auth0UserId, cvId),
      ensured: true,
    });
  }

  /** Generates and saves a CV's thumbnail; throws when it failed, so the queue logs it. */
  private async generateCvThumbnail(
    auth0UserId: string,
    cvId: string,
  ): Promise<void> {
    this.logger.log(`Generating CV thumbnail for CV ${cvId}`);
    const result = await this.cvService.generateCvThumbnail(auth0UserId, cvId);
    if (!result.success) {
      throw result.error;
    }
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
      this.debounceMap.delete(resourceId);
      this.logger.log(
        `Debounce period elapsed for ${resourceType} ${resourceId}, queueing thumbnail generation...`,
      );
      this.enqueue({
        resourceId,
        resourceType,
        run: generationFn,
        ensured: false,
      });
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

  /** Adds a generation to the queue (once per resource) and starts the queue. */
  private enqueue(item: QueuedGeneration): void {
    if (this.queuedIds.has(item.resourceId)) {
      // Already waiting: it renders the resource as it is when its turn comes.
      return;
    }
    if (this.queue.length >= this.MAX_QUEUED) {
      this.logger.warn(
        `Thumbnail queue full (${this.MAX_QUEUED}); skipped ${item.resourceType} ${item.resourceId}`,
      );
      return;
    }
    this.queue.push(item);
    this.queuedIds.add(item.resourceId);
    void this.drain();
  }

  /** Runs the queued generations one at a time until the queue is empty. */
  private async drain(): Promise<void> {
    if (this.draining) {
      return;
    }
    this.draining = true;
    try {
      let item = this.queue.shift();
      while (item) {
        this.queuedIds.delete(item.resourceId);
        this.runningIds.add(item.resourceId);
        try {
          await item.run();
          this.ensureFailedAt.delete(item.resourceId);
          this.logger.log(
            `Successfully generated thumbnail for ${item.resourceType} ${item.resourceId}`,
          );
        } catch (error) {
          if (item.ensured) {
            this.ensureFailedAt.set(item.resourceId, Date.now());
          }
          this.logger.error(
            `Failed to generate thumbnail for ${item.resourceType} ${item.resourceId}: ${
              error instanceof Error ? error.message : String(error)
            }`,
            error instanceof Error ? error.stack : undefined,
          );
        } finally {
          this.runningIds.delete(item.resourceId);
        }
        item = this.queue.shift();
      }
    } finally {
      this.draining = false;
    }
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
    // Not the one running: it finishes on its own.
    this.queue.length = 0;
    this.queuedIds.clear();
    this.logger.debug('Cleared all pending thumbnail generations');
  }

  /**
   * Get service status
   */
  getStatus(): {
    pendingCount: number;
    queuedCount: number;
    cvCount: number;
    templateCount: number;
  } {
    const entries = Array.from(this.debounceMap.values());
    return {
      pendingCount: entries.length,
      queuedCount: this.queue.length,
      cvCount: entries.filter((e) => e.resourceType === 'cv').length,
      templateCount: entries.filter((e) => e.resourceType === 'template')
        .length,
    };
  }
}
