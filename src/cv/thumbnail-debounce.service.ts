import {
  Injectable,
  Inject,
  forwardRef,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { LoggerService } from '../logger/logger.service';
import { CvService } from './cv.service';
import { TemplatesService } from './templates.service';
import { TemplatePreviewService } from './template-preview.service';

interface DebounceEntry {
  timeoutHandle: NodeJS.Timeout;
  resourceType: 'cv' | 'template';
  lastModifiedAt: number;
}

interface QueuedGeneration {
  resourceId: string;
  resourceType: 'cv' | 'template';
  run: () => Promise<void>;
  /** Queued by `ensureCvThumbnail` (the CV list's repair): a failure backs off. */
  ensured: boolean;
}

@Injectable()
export class ThumbnailDebounceService implements OnModuleDestroy {
  private readonly debounceMap = new Map<string, DebounceEntry>();
  private readonly DEBOUNCE_DELAY_MS = 2 * 60 * 1000; // 2 minutes
  private diagnosticInterval: NodeJS.Timeout;

  /**
   * Generations wait in two lanes and run one at a time (each renders in a
   * page of the shared Chrome pool): changes (an edit, a template) first and
   * never dropped for being many, then the CV list's repairs, which can be
   * many after a deploy and are capped. A restart loses what still waits.
   */
  private readonly changeLane: QueuedGeneration[] = [];
  private readonly repairLane: QueuedGeneration[] = [];
  private readonly queuedIds = new Set<string>();
  private readonly runningIds = new Set<string>();
  private draining = false;
  /** Set on shutdown: nothing new is queued or started. */
  private stopped = false;
  /** Beyond this many waiting repairs new ones are dropped (a later list asks again). */
  private readonly MAX_QUEUED_REPAIRS = 500;
  /** When a repair failed: the CV is not repaired again for a while. */
  private readonly ensureFailedAt = new Map<string, number>();
  private readonly ENSURE_FAILURE_BACKOFF_MS = 30 * 60 * 1000; // 30 minutes

  constructor(
    @Inject(forwardRef(() => CvService))
    private readonly cvService: CvService,
    @Inject(forwardRef(() => TemplatesService))
    private readonly templatesService: TemplatesService,
    @Inject(forwardRef(() => TemplatePreviewService))
    private readonly templatePreviewService: TemplatePreviewService,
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
    this.stopped = true;
    this.clearAll();
  }

  /**
   * Schedule thumbnail generation for a CV with debouncing
   * Cancels any pending generation and schedules a new one
   */
  scheduleCvThumbnailGeneration(auth0UserId: string, cvId: string): void {
    this.scheduleGeneration(cvId, 'cv', () =>
      this.generateCvThumbnail(auth0UserId, cvId, false),
    );
  }

  /**
   * Repairs a CV's thumbnail soon, without the 2-minute wait, unless a
   * generation is already scheduled, queued or running for it, or a repair
   * failed in the last 30 minutes. For CVs the list finds with no thumbnail
   * or an old one (which also covers timers lost to a restart); the
   * generation checks again first, since another instance may have done it.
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
      run: () => this.generateCvThumbnail(auth0UserId, cvId, true),
      ensured: true,
    });
  }

  /**
   * Generates and saves a CV's thumbnail; throws when it failed, so the queue
   * logs it. A CV deleted meanwhile is skipped, not a failure.
   */
  private async generateCvThumbnail(
    auth0UserId: string,
    cvId: string,
    onlyIfNeeded: boolean,
  ): Promise<void> {
    this.logger.log(`Generating CV thumbnail for CV ${cvId}`);
    const result = await this.cvService.generateCvThumbnail(auth0UserId, cvId, {
      onlyIfNeeded,
    });
    if (!result.success) {
      if (result.error instanceof NotFoundException) {
        this.logger.log(`Skipped the thumbnail of CV ${cvId}: it is gone`);
        return;
      }
      throw result.error;
    }
  }

  /**
   * Schedule thumbnail generation for a Template with debouncing
   * Cancels any pending generation and schedules a new one. `alsoRun` runs in
   * the same debounced slot first and must not throw (the template check).
   */
  scheduleTemplateThumbnailGeneration(
    templateId: string,
    alsoRun?: () => Promise<void>,
  ): void {
    this.scheduleGeneration(templateId, 'template', async () => {
      this.logger.log(
        `Executing debounced template thumbnail generation for template ${templateId}`,
      );
      await alsoRun?.();
      await this.generateTemplateImages(templateId);
    });
  }

  /**
   * Queues a template's images now, without the debounce wait: for a change
   * that is complete when the request returns (a created or updated template,
   * a manual regeneration). It runs behind the same one-at-a-time queue, so
   * the request holds no Chrome page, and a template already waiting in the
   * queue is not queued twice.
   */
  queueTemplateImages(templateId: string): void {
    this.enqueue({
      resourceId: templateId,
      resourceType: 'template',
      run: () => this.generateTemplateImages(templateId),
      ensured: false,
    });
  }

  /**
   * The one path that makes a template's images, for the debounce and for
   * {@link queueTemplateImages}: the card, then the large preview's page
   * images, both from the template as it is now.
   */
  private async generateTemplateImages(templateId: string): Promise<void> {
    await this.templatesService.generateAndUploadThumbnail(templateId);
    await this.templatePreviewService.generateAndStorePageImages(templateId);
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

  /**
   * Queues a generation (once per resource) and starts the queue. A change
   * for a resource waiting as a repair moves it to the change lane.
   */
  private enqueue(item: QueuedGeneration): void {
    if (this.stopped) {
      return;
    }
    if (this.queuedIds.has(item.resourceId)) {
      const waitingRepair = this.repairLane.findIndex(
        (queued) => queued.resourceId === item.resourceId,
      );
      if (!item.ensured && waitingRepair !== -1) {
        this.repairLane.splice(waitingRepair, 1);
        this.changeLane.push(item);
      }
      // Otherwise already waiting: it renders the resource as it is when its turn comes.
      return;
    }
    if (item.ensured && this.repairLane.length >= this.MAX_QUEUED_REPAIRS) {
      this.logger.warn(
        `Thumbnail repair queue full (${this.MAX_QUEUED_REPAIRS}); skipped ${item.resourceType} ${item.resourceId}`,
      );
      return;
    }
    (item.ensured ? this.repairLane : this.changeLane).push(item);
    this.queuedIds.add(item.resourceId);
    void this.drain();
  }

  /** The next generation to run: changes before repairs. */
  private nextGeneration(): QueuedGeneration | undefined {
    return this.changeLane.shift() ?? this.repairLane.shift();
  }

  /** Runs the queued generations one at a time until the queue is empty. */
  private async drain(): Promise<void> {
    if (this.draining) {
      return;
    }
    this.draining = true;
    try {
      let item = this.stopped ? undefined : this.nextGeneration();
      while (item) {
        this.queuedIds.delete(item.resourceId);
        this.runningIds.add(item.resourceId);
        try {
          await item.run();
          this.ensureFailedAt.delete(item.resourceId);
          this.logger.log(
            `Thumbnail generation done for ${item.resourceType} ${item.resourceId}`,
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
        item = this.stopped ? undefined : this.nextGeneration();
      }
    } finally {
      this.draining = false;
    }
  }

  /**
   * Cancels a resource's scheduled and queued generations (e.g. a CV being
   * deleted). One already running finishes on its own.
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
    if (this.queuedIds.delete(resourceId)) {
      for (const lane of [this.changeLane, this.repairLane]) {
        const index = lane.findIndex(
          (queued) => queued.resourceId === resourceId,
        );
        if (index !== -1) {
          lane.splice(index, 1);
        }
      }
    }
    this.ensureFailedAt.delete(resourceId);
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
    this.changeLane.length = 0;
    this.repairLane.length = 0;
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
      queuedCount: this.changeLane.length + this.repairLane.length,
      cvCount: entries.filter((e) => e.resourceType === 'cv').length,
      templateCount: entries.filter((e) => e.resourceType === 'template')
        .length,
    };
  }
}
