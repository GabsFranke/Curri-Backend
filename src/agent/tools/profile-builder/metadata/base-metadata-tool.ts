import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { SectionType } from '@prisma/client';
import { LoggerService } from '../../../../logger/logger.service';
import { AgentState } from '../../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../../../hierarchical/utils/artifact-management.util';
import { createUiAction } from '../../../dto/ui-action.factory';
import { UiActionDto } from '../../../dto/ui-action.dto';

/**
 * Base class for metadata tools that use the versioning system
 * Provides common functionality for metadata operations on profile items
 */
export abstract class BaseMetadataTool extends DynamicStructuredTool {
  protected readonly profileVersionService: ProfileVersionService;
  protected readonly auth0UserId: string;
  protected readonly logger = new LoggerService();

  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
    config: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: config.name,
      description:
        config.description +
        '\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: config.schema,
      func: async (
        args: Record<string, unknown>,
        _runManager?: unknown,
        runnableConfig?: {
          configurable?: {
            state?: AgentState;
            emitUiAction?: (uiAction: UiActionDto) => void;
          };
        },
      ): Promise<string> => {
        // Extract user_facing_msg for logging/streaming
        const userFacingMsg = args.user_facing_msg as string | undefined;

        this.logger.debug(
          `${config.name} called with args: ${JSON.stringify(args)}`,
        );

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Get state and emitter callback from config
          const state = runnableConfig?.configurable?.state;
          const emitUiAction = runnableConfig?.configurable?.emitUiAction;

          // Implement artifact-based ID retrieval for itemId (for section-level metadata tools)
          if (!args.itemId && state && args.sectionType) {
            const itemId = getResourceArtifact(state, 'item_id', this.logger);
            if (itemId) {
              this.logger.debug(
                `Using item_id from shared_artifacts: ${itemId} for ${config.name}`,
              );
              args.itemId = itemId;
            }
          }

          // Log itemId source if present
          if (args.itemId) {
            const source = state?.shared_artifacts?.item_id
              ? 'artifacts'
              : 'parameter';
            const itemIdValue = args.itemId as unknown;
            const itemIdStr =
              typeof itemIdValue === 'string'
                ? itemIdValue
                : String(itemIdValue);
            this.logger.debug(`item_id source: ${source}, value: ${itemIdStr}`);

            // Validate itemId format if provided
            if (!isValidResourceId(itemIdValue)) {
              const invalidIdStr =
                typeof itemIdValue === 'string'
                  ? itemIdValue
                  : String(itemIdValue);
              this.logger.warn(`Invalid item_id format: ${invalidIdStr}`);
              return JSON.stringify({
                error: 'InvalidResourceId',
                message: `Invalid item_id format. Expected a valid UUID, got: ${invalidIdStr}`,
                required_id: 'item_id',
                provided_value: invalidIdStr,
                user_facing_msg: userFacingMsg,
              });
            }
          }

          // Execute the tool-specific operation
          const result = await this.executeOperation(args);

          // Emit UI action via callback if available
          if (emitUiAction) {
            emitUiAction(result.uiAction);
            this.logger.debug(
              `Emitted UI action ${result.uiAction.type} via callback`,
            );
          } else {
            this.logger.warn(
              `emitUiAction callback not available, including uiAction in response (legacy mode)`,
            );
          }

          // Preserve itemId in shared_artifacts if it was used
          let updatedArtifacts = state?.shared_artifacts || {};
          if (args.itemId && state) {
            updatedArtifacts = setResourceArtifact(
              updatedArtifacts,
              'item_id',
              args.itemId as string,
              this.logger,
            );
          }

          // Return simple message without uiAction if callback is available
          if (emitUiAction) {
            return JSON.stringify({
              summary: result.summary,
              shared_artifacts: updatedArtifacts,
              user_facing_msg: userFacingMsg,
            });
          } else {
            // Legacy mode: include uiAction in response
            return JSON.stringify({
              ...result,
              shared_artifacts: updatedArtifacts,
              user_facing_msg: userFacingMsg,
            });
          }
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error in ${config.name}:`, errorMessage);
          return JSON.stringify({
            error: 'ToolExecutionFailed',
            message: `Failed to execute ${config.name}. Details: ${errorMessage}`,
            tool_name: config.name,
            user_facing_msg: userFacingMsg,
          });
        }
      },
    });

    this.profileVersionService = profileVersionService;
    this.auth0UserId = auth0UserId;
    this.logger.setContext(config.name);
  }

  /**
   * Execute the metadata operation
   * Must be implemented by subclasses
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }>;

  /**
   * Map section type string to Prisma SectionType enum
   */
  protected getSectionType(sectionType: string): SectionType {
    const mapping: Record<string, SectionType> = {
      aboutMe: SectionType.ABOUT_ME,
      skillsSummary: SectionType.SKILLS_SUMMARY,
      experience: SectionType.EXPERIENCE,
      education: SectionType.EDUCATION,
      projects: SectionType.PROJECTS,
      certifications: SectionType.CERTIFICATIONS,
      awards: SectionType.AWARDS,
      publications: SectionType.PUBLICATIONS,
      volunteer: SectionType.VOLUNTEER_EXPERIENCE,
    };

    const mapped = mapping[sectionType];
    if (!mapped) {
      throw new Error(`Unknown section type: ${sectionType}`);
    }
    return mapped;
  }

  /**
   * Normalizes metadata from array-like structure to flat object.
   * Handles legacy data where metadata was stored as {"0": {key: "x", value: "y"}, "1": {...}}
   * Converts to flat structure: {"x": "y", ...}
   *
   * @param metadata - Metadata object that may contain array-like structure
   * @returns Normalized flat metadata object
   */
  protected normalizeMetadata(
    metadata: Record<string, unknown>,
  ): Record<string, unknown> {
    const normalized: Record<string, unknown> = {};

    for (const key in metadata) {
      const value = metadata[key];

      // Check if this is an array-like entry with numeric key and {key, value} structure
      if (
        /^\d+$/.test(key) &&
        value !== null &&
        typeof value === 'object' &&
        'key' in value &&
        'value' in value
      ) {
        // Extract the actual key-value pair
        const item = value as { key: string; value: unknown };
        normalized[item.key] = item.value;
      } else {
        // Keep as-is (already in correct format)
        normalized[key] = value;
      }
    }

    return normalized;
  }
}
