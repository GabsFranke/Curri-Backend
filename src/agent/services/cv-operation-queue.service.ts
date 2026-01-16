import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../logger/logger.service';

interface QueuedOperation<T> {
  id: string;
  cvId: string;
  operation: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
  timestamp: number;
}

@Injectable()
export class CvOperationQueueService {
  private readonly queues = new Map<string, QueuedOperation<unknown>[]>();
  private readonly processing = new Set<string>();
  private readonly logger = new LoggerService();

  constructor() {
    this.logger.setPath('agent/services/cv-operation-queue');
  }

  /**
   * Queue an operation for a specific CV to ensure sequential execution
   */
  async queueOperation<T>(
    cvId: string,
    operationId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const queuedOp: QueuedOperation<T> = {
        id: operationId,
        cvId,
        operation,
        resolve,
        reject,
        timestamp: Date.now(),
      };

      // Get or create queue for this CV
      if (!this.queues.has(cvId)) {
        this.queues.set(cvId, []);
      }

      const queue = this.queues.get(cvId)!;
      queue.push(queuedOp);

      this.logger.debug(
        `Queued operation ${operationId} for CV ${cvId}. Queue length: ${queue.length}`,
      );

      // Start processing if not already processing
      void this.processQueue(cvId);
    });
  }

  private async processQueue(cvId: string): Promise<void> {
    // Prevent concurrent processing of the same CV queue
    if (this.processing.has(cvId)) {
      return;
    }

    this.processing.add(cvId);

    try {
      const queue = this.queues.get(cvId);
      if (!queue || queue.length === 0) {
        return;
      }

      while (queue.length > 0) {
        const operation = queue.shift()!;

        this.logger.debug(
          `Processing operation ${operation.id} for CV ${cvId}. Remaining in queue: ${queue.length}`,
        );

        try {
          const result = await operation.operation();
          operation.resolve(result);

          this.logger.debug(
            `Completed operation ${operation.id} for CV ${cvId}`,
          );
        } catch (error) {
          this.logger.error(
            `Failed operation ${operation.id} for CV ${cvId}: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined,
          );
          operation.reject(error);
        }
      }

      // Clean up empty queue
      if (queue.length === 0) {
        this.queues.delete(cvId);
      }
    } finally {
      this.processing.delete(cvId);
    }
  }

  /**
   * Get queue status for debugging
   */
  getQueueStatus(cvId: string): {
    queueLength: number;
    isProcessing: boolean;
    operations: Array<{ id: string; timestamp: number }>;
  } {
    const queue = this.queues.get(cvId) || [];
    return {
      queueLength: queue.length,
      isProcessing: this.processing.has(cvId),
      operations: queue.map((op) => ({ id: op.id, timestamp: op.timestamp })),
    };
  }

  /**
   * Clear all queues (for testing purposes)
   */
  clearAllQueues(): void {
    this.queues.clear();
    this.processing.clear();
    this.logger.debug('Cleared all CV operation queues');
  }

  /**
   * Get overall service status
   */
  getServiceStatus(): {
    totalQueues: number;
    totalOperations: number;
    processingQueues: number;
  } {
    const totalOperations = Array.from(this.queues.values()).reduce(
      (sum, queue) => sum + queue.length,
      0,
    );

    return {
      totalQueues: this.queues.size,
      totalOperations,
      processingQueues: this.processing.size,
    };
  }
}
