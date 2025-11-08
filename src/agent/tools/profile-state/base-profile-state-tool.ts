import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from '../../../logger/logger.service';
import { AgentState } from '../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
} from '../../hierarchical/utils/artifact-management.util';
import { createUiAction } from '../../dto/ui-action.factory';

/**
 * Base class for profile state management tools
 * Handles artifact storage and merging for profile data updates
 */
export abstract class BaseProfileStateTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(toolConfig: {
    name: string;
    description: string;
    schema: z.ZodSchema<Record<string, unknown>>;
  }) {
    super({
      name: toolConfig.name,
      description: toolConfig.description,
      schema: toolConfig.schema,
      // eslint-disable-next-line @typescript-eslint/require-await
      func: async (
        args: Record<string, unknown>,
        _runManager?: unknown,
        runnableConfig?: {
          configurable?: {
            state?: AgentState;
          };
        },
      ) => {
        this.logger.debug(
          `${toolConfig.name} called with args: ${JSON.stringify(args)}`,
        );

        try {
          // Get state from config
          const state = runnableConfig?.configurable?.state;

          // Execute the tool-specific operation
          const { summary, uiAction, profileDataUpdate } =
            this.executeOperation(args);

          // Get existing profileData artifact
          let existingProfileData: Record<string, unknown> = {};
          if (state) {
            existingProfileData =
              getResourceArtifact<Record<string, unknown>>(
                state,
                'profileData',
                this.logger,
              ) || {};
          }

          // Merge new profile data with existing
          const updatedProfileData = {
            ...existingProfileData,
            ...profileDataUpdate,
          };

          this.logger.debug(
            `Merged profileData artifact for ${toolConfig.name}: ${JSON.stringify(updatedProfileData)}`,
          );

          // Store updated profileData in shared_artifacts
          const updatedArtifacts = state
            ? setResourceArtifact(
                state.shared_artifacts || {},
                'profileData',
                updatedProfileData,
                this.logger,
              )
            : { profileData: updatedProfileData };

          return JSON.stringify({
            summary,
            uiAction,
            shared_artifacts: updatedArtifacts,
          });
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error in ${toolConfig.name}:`, errorMessage);
          return `Error: Failed to execute ${toolConfig.name}. Details: ${errorMessage}`;
        }
      },
    });

    this.logger.setContext(toolConfig.name);
    this.logger.setPath('agent/tools/profile-state');
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   * @returns Object containing summary, uiAction, and profileDataUpdate
   */
  protected abstract executeOperation(args: Record<string, unknown>): {
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
    profileDataUpdate: Record<string, unknown>;
  };
}
