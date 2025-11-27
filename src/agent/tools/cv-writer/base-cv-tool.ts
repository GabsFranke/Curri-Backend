import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../cv/cv.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { v4 as uuidv4 } from 'uuid';
import { AgentState } from '../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../../hierarchical/utils/artifact-management.util';

export abstract class BaseCvTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected cvService: CvService,
    protected auth0UserId: string,
    protected cvOperationQueue: CvOperationQueueService,
    toolConfig: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: toolConfig.name,
      description: toolConfig.description,
      schema: toolConfig.schema,
      func: async (
        args: Record<string, unknown>,
        _runManager?: unknown,
        runnableConfig?: {
          configurable?: {
            state?: AgentState;
          };
        },
      ) => {
        const operationId = `${toolConfig.name}_${uuidv4().substring(0, 8)}`;

        this.logger.log(
          `${toolConfig.name} called with args: ${JSON.stringify(args)} by user ${this.auth0UserId}`,
        );

        try {
          // Get state from config
          const state = runnableConfig?.configurable?.state;

          // Retrieve cvId using artifact precedence if not provided in args
          let cvId = args.cvId as string | undefined;
          if (!cvId && state) {
            cvId = getResourceArtifact(state, 'cvId', this.logger);
            if (cvId) {
              this.logger.debug(
                `Using cvId from artifacts/context: ${cvId} for ${toolConfig.name}`,
              );
              // Update args with the retrieved cvId
              args.cvId = cvId;
            }
          }

          if (!cvId) {
            return `Error: No cvId provided and none found in context or artifacts.`;
          }

          // Validate cvId format
          if (!isValidResourceId(cvId)) {
            this.logger.warn(
              `Invalid cvId format: ${String(cvId)}, attempting to use context cvId`,
            );
            // Try to fall back to context cvId
            const contextCvId = state?.context?.cvId as string | undefined;
            if (contextCvId && isValidResourceId(contextCvId)) {
              this.logger.debug(`Falling back to context cvId: ${contextCvId}`);
              cvId = contextCvId;
              args.cvId = cvId;
            } else {
              return `Error: Invalid cvId format. Expected a valid UUID, got: ${String(cvId)}`;
            }
          }

          // Verify CV exists in database
          const cvExists = await this.cvService.cvExists(
            this.auth0UserId,
            cvId,
          );
          if (!cvExists) {
            this.logger.error(
              `CV ${cvId} not found for user ${this.auth0UserId}`,
            );
            return `Error: CV with ID ${cvId} not found. Please ensure the CV exists before performing operations on it.`;
          }

          // Queue the operation to ensure sequential execution per CV
          const result = await this.cvOperationQueue.queueOperation(
            cvId,
            operationId,
            () => this.executeOperation(args),
          );

          // Parse result to check if it contains artifacts
          let resultObj: { shared_artifacts?: Record<string, unknown> } = {};
          try {
            const parsed: unknown = JSON.parse(result);
            if (parsed && typeof parsed === 'object') {
              resultObj = parsed as {
                shared_artifacts?: Record<string, unknown>;
              };
            }
          } catch {
            // Not JSON, return as-is
            return result;
          }

          // Preserve cvId in shared_artifacts
          const updatedArtifacts = state
            ? setResourceArtifact(
                state.shared_artifacts || {},
                'cvId',
                cvId,
                this.logger,
              )
            : { cvId };

          // Merge with any artifacts from the operation result
          const finalArtifacts = {
            ...updatedArtifacts,
            ...(resultObj.shared_artifacts || {}),
          };

          return JSON.stringify({
            ...resultObj,
            shared_artifacts: finalArtifacts,
          });
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in ${toolConfig.name} for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to execute ${toolConfig.name}. Details: ${getErrorMessage(error)}`;
        }
      },
    });

    this.logger.setContext(toolConfig.name);
    this.logger.setPath('agent/cv-writer/tools');
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   */
  protected abstract executeOperation(
    args: Record<string, unknown>,
  ): Promise<string>;

  protected itemExists(
    items: { id?: string }[] | null | undefined,
    id: string,
  ): boolean {
    if (!items) {
      return false;
    }
    return items.some((item) => item.id === id);
  }
}
