import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';
import { AgentState } from '../../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../../../hierarchical/utils/artifact-management.util';

export class GetCvByIdTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_cv_by_id',
      description:
        'Fetches the full details of a specific CV using its ID. Use this tool when you know the ID of the CV you need to inspect or modify. If no cvId is provided, it will use the cvId from the current context or artifacts.',
      schema: z.object({
        cvId: z
          .string()
          .optional()
          .describe(
            'The UUID of the CV to fetch. If not provided, will use cvId from context or artifacts.',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Retrieving your CV details"',
          ),
      }),
      func: async (
        { cvId, user_facing_msg }: { cvId?: string; user_facing_msg?: string },
        _runManager?: unknown,
        config?: {
          configurable?: {
            state?: AgentState;
          };
        },
      ) => {
        try {
          // Get state from config
          const state = config?.configurable?.state;

          // Retrieve cvId using artifact precedence if not provided
          let finalCvId = cvId;
          if (!finalCvId && state) {
            finalCvId = getResourceArtifact(state, 'cvId', this.logger);
            if (finalCvId) {
              this.logger.debug(
                `Using cvId from artifacts/context: ${finalCvId}`,
              );
            }
          }

          if (!finalCvId) {
            return `Error: No cvId provided and none found in context or artifacts.`;
          }

          // Validate cvId format
          if (!isValidResourceId(finalCvId)) {
            this.logger.warn(
              `Invalid cvId format: ${String(finalCvId)}, attempting to use context cvId`,
            );
            // Try to fall back to context cvId
            const contextCvId = state?.context?.cvId as string | undefined;
            if (contextCvId && isValidResourceId(contextCvId)) {
              this.logger.debug(`Falling back to context cvId: ${contextCvId}`);
              finalCvId = contextCvId;
            } else {
              return `Error: Invalid cvId format. Expected a valid UUID, got: ${String(finalCvId)}`;
            }
          }

          const result = await this.cvService.getCvWithTemplate(
            this.auth0UserId,
            finalCvId,
          );

          if (!result.success) {
            const serviceErrorMessage = getErrorMessage(
              result.error,
              `Service error while fetching CV ${finalCvId} for user ${this.auth0UserId}`,
            );
            this.logger.error(serviceErrorMessage, result.error.stack);
            return `Error: Could not retrieve the CV with ID ${finalCvId}. Details: ${getErrorMessage(result.error)}`;
          }

          const cv = result.data;
          if (!cv) {
            return `Error: No CV found with ID ${finalCvId}.`;
          }

          // Preserve cvId in shared_artifacts
          const updatedArtifacts = state
            ? setResourceArtifact(
                state.shared_artifacts || {},
                'cvId',
                finalCvId,
                this.logger,
              )
            : { cvId: finalCvId };

          return JSON.stringify({
            cv,
            shared_artifacts: updatedArtifacts,
            user_facing_msg,
          });
        } catch (error) {
          const contextMessage = `Error in GetCvByIdTool for user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve the CV. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetCvByIdTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
