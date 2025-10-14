import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../cv/cv.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { v4 as uuidv4 } from 'uuid';

export abstract class BaseCvTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected cvService: CvService,
    protected auth0UserId: string,
    protected cvOperationQueue: CvOperationQueueService,
    config: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: config.name,
      description: config.description,
      schema: config.schema,
      func: async (args: Record<string, unknown>) => {
        const operationId = `${config.name}_${uuidv4().substring(0, 8)}`;

        this.logger.log(
          `${config.name} called with args: ${JSON.stringify(args)} by user ${this.auth0UserId}`,
        );

        try {
          // Queue the operation to ensure sequential execution per CV
          const result = await this.cvOperationQueue.queueOperation(
            args.cvId as string,
            operationId,
            () => this.executeOperation(args),
          );

          return result;
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in ${config.name} for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to execute ${config.name}. Details: ${getErrorMessage(error)}`;
        }
      },
    });

    this.logger.setContext(config.name);
    this.logger.setPath('agent/cv-writer/tools');
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   */
  protected abstract executeOperation(
    args: Record<string, unknown>,
  ): Promise<string>;

  protected itemExists(
    items: { id?: string }[] | undefined,
    id: string,
  ): boolean {
    if (!items) {
      return false;
    }
    return items.some((item) => item.id === id);
  }
}
