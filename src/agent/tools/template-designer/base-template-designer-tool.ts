import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { TemplatesService } from '../../../cv/templates.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';

export abstract class BaseTemplateDesignerTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected templatesService: TemplatesService,
    protected auth0UserId: string,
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
        this.logger.log(
          `${config.name} called with args: ${JSON.stringify(args)} by user ${this.auth0UserId}`,
        );

        try {
          const result = await this.executeOperation(args);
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
    this.logger.setPath('agent/template-designer/tools');
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   */
  protected abstract executeOperation(
    args: Record<string, unknown>,
  ): Promise<string>;
}
