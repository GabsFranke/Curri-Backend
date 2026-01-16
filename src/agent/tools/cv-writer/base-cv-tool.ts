import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../cv/cv.service';
import { CvOperationQueueService } from '../../services/cv-operation-queue.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { randomUUID } from 'crypto';
import { AgentState } from '../../types/agent-state';
import {
  setResourceArtifact,
  isValidResourceId,
} from '../../hierarchical/utils/artifact-management.util';

export abstract class BaseCvTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected cvService: CvService,
    protected auth0UserId: string,
    protected cvOperationQueue: CvOperationQueueService,
    protected thumbnailDebounceService: ThumbnailDebounceService,
    toolConfig: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: toolConfig.name,
      description:
        toolConfig.description +
        '\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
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
        const operationId = `${toolConfig.name}_${randomUUID().substring(0, 8)}`;

        // Extract user_facing_msg for logging/streaming
        const userFacingMsg = args.user_facing_msg as string | undefined;

        this.logger.log(
          `${toolConfig.name} called with args: ${JSON.stringify(args)} by user ${this.auth0UserId}`,
        );

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Get state from config
          const state = runnableConfig?.configurable?.state;

          // Retrieve cvId using artifact precedence if not provided in args
          let cvId = args.cvId as string | undefined;
          let cvIdSource: 'parameter' | 'artifacts' | 'context' | 'none' =
            'none';

          if (cvId) {
            cvIdSource = 'parameter';
            this.logger.debug(
              `Using cvId from parameter: ${cvId} for ${toolConfig.name}`,
            );
          } else if (state) {
            // Check artifacts first
            const artifactCvId = state.shared_artifacts?.cvId as
              | string
              | undefined;
            if (artifactCvId) {
              cvId = artifactCvId;
              cvIdSource = 'artifacts';
              this.logger.debug(
                `Using cvId from shared_artifacts: ${cvId} for ${toolConfig.name}`,
              );
              args.cvId = cvId;
            } else {
              // Fall back to context
              const contextCvId = state.context?.cvId as string | undefined;
              if (contextCvId) {
                cvId = contextCvId;
                cvIdSource = 'context';
                this.logger.debug(
                  `Using cvId from context: ${cvId} for ${toolConfig.name}`,
                );
                args.cvId = cvId;
              }
            }
          }

          if (!cvId) {
            return JSON.stringify({
              error: 'MissingResourceId',
              message:
                'No cvId provided. Please provide cvId as a parameter or ensure it exists in shared context.',
              required_id: 'cvId',
              checked_locations: [
                'args.cvId',
                'shared_artifacts.cvId',
                'context.cvId',
              ],
              user_facing_msg: userFacingMsg,
            });
          }

          // Validate cvId format
          if (!isValidResourceId(cvId)) {
            this.logger.warn(
              `Invalid cvId format: ${String(cvId)} from ${cvIdSource}`,
            );
            return JSON.stringify({
              error: 'InvalidResourceId',
              message: `Invalid cvId format. Expected a valid UUID, got: ${String(cvId)}`,
              required_id: 'cvId',
              provided_value: String(cvId),
              source: cvIdSource,
              user_facing_msg: userFacingMsg,
            });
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
            return JSON.stringify({
              error: 'ResourceNotFound',
              message: `CV with ID ${cvId} not found. Please ensure the CV exists before performing operations on it.`,
              required_id: 'cvId',
              provided_value: cvId,
              source: cvIdSource,
              user_facing_msg: userFacingMsg,
            });
          }

          // Queue the operation to ensure sequential execution per CV
          const result = await this.cvOperationQueue.queueOperation(
            cvId,
            operationId,
            () => this.executeOperation(args),
          );

          // Schedule debounced thumbnail generation after successful operation
          this.thumbnailDebounceService.scheduleCvThumbnailGeneration(
            this.auth0UserId,
            cvId,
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
            // Not JSON, wrap it in an object with user_facing_msg
            return JSON.stringify({
              result,
              user_facing_msg: userFacingMsg,
            });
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
            user_facing_msg: userFacingMsg,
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
          return JSON.stringify({
            error: 'ToolExecutionFailed',
            message: `Failed to execute ${toolConfig.name}. Details: ${getErrorMessage(error)}`,
            tool_name: toolConfig.name,
            user_facing_msg: userFacingMsg,
          });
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

