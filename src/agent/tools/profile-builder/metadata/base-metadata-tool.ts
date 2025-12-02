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
          // Get state from config
          const state = runnableConfig?.configurable?.state;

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
            this.logger.debug(
              `item_id source: ${source}, value: ${args.itemId}`,
            );

            // Validate itemId format if provided
            if (!isValidResourceId(args.itemId)) {
              this.logger.warn(
                `Invalid item_id format: ${String(args.itemId)}`,
              );
              return JSON.stringify({
                error: 'InvalidResourceId',
                message: `Invalid item_id format. Expected a valid UUID, got: ${String(args.itemId)}`,
                required_id: 'item_id',
                provided_value: String(args.itemId),
                user_facing_msg: userFacingMsg,
              });
            }
          }

          // Execute the tool-specific operation
          const result = await this.executeOperation(args);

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

          return JSON.stringify({
            ...result,
            shared_artifacts: updatedArtifacts,
            user_facing_msg: userFacingMsg,
          });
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
    this.logger.setPath('agent/tools/profile-builder/metadata');
  }

  /**
   * Execute the metadata operation
   * Must be implemented by subclasses
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: any;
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
}
