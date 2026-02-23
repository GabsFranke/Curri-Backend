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
import { UiActionDto } from '../../dto/ui-action.dto';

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
            emitUiAction?: (uiAction: UiActionDto) => void;
          };
        },
      ) => {
        const operationId = `${toolConfig.name}_${randomUUID().substring(0, 8)}`;

        // Extract user_facing_msg for logging/streaming
        const userFacingMsg = args.user_facing_msg as string | undefined;

        this.logger.log(
          `${toolConfig.name} called with args: ${JSON.stringify(args)}`,
        );

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Get state and emitter callback from config
          const state = runnableConfig?.configurable?.state;
          const emitUiAction = runnableConfig?.configurable?.emitUiAction;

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

          // Emit UI action via callback if available and present in result
          if (emitUiAction && result.uiAction) {
            emitUiAction(result.uiAction);
            this.logger.debug(
              `Emitted UI action ${result.uiAction.type} via callback`,
            );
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
            ...(result.shared_artifacts || {}),
            cvId, // Ensure cvId is preserved
          };

          // Return result without uiAction if callback is available
          const responseObj = { ...result };
          if (emitUiAction) {
            delete responseObj.uiAction; // Remove uiAction from response
          }

          return JSON.stringify({
            ...responseObj,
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
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   * Returns an object with summary, optional uiAction, and optional shared_artifacts
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary?: string;
    uiAction?: UiActionDto;
    shared_artifacts?: Record<string, unknown>;
    [key: string]: unknown;
  }>;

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
