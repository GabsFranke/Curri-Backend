import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { LoggerService } from '../../../logger/logger.service';
import { createUiAction } from '../../dto/ui-action.factory';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { SectionType } from '@prisma/client';

/**
 * Base class for profile state management tools
 * Uses ProfileVersionService to persist drafts to database
 */
export abstract class BaseProfileStateTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected readonly profileVersionService: ProfileVersionService,
    protected readonly auth0UserId: string,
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
      func: async (args: Record<string, unknown>) => {
        this.logger.debug(
          `${toolConfig.name} called with args: ${JSON.stringify(args)}`,
        );

        try {
          // Execute the tool-specific operation
          const { summary, uiAction } = await this.executeOperation(args);

          return JSON.stringify({
            summary,
            uiAction,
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
   * @returns Object containing summary and uiAction (PROFILE_ITEMS_STAGED)
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }>;

  /**
   * Helper method to get section type enum from string
   */
  protected getSectionType(sectionName: string): SectionType {
    const sectionTypeMap: Record<string, SectionType> = {
      aboutMe: SectionType.ABOUT_ME,
      experience: SectionType.EXPERIENCE,
      education: SectionType.EDUCATION,
      skills: SectionType.SKILLS,
      skillsSummary: SectionType.SKILLS_SUMMARY,
      certifications: SectionType.CERTIFICATIONS,
      projects: SectionType.PROJECTS,
      publications: SectionType.PUBLICATIONS,
      awards: SectionType.AWARDS,
      volunteerExperience: SectionType.VOLUNTEER_EXPERIENCE,
    };

    const sectionType = sectionTypeMap[sectionName];
    if (!sectionType) {
      throw new Error(`Unknown section type: ${sectionName}`);
    }

    return sectionType;
  }

  /**
   * Helper method to get existing data for an item (draft takes priority over active)
   * @param canonicalId - The canonical ID of the item
   * @param sectionType - The section type
   * @returns Existing data or empty object if not found
   */
  protected async getExistingData(
    canonicalId: string,
    sectionType: SectionType,
  ): Promise<Record<string, any>> {
    try {
      const existingProfile =
        await this.profileVersionService.getProfileWithDrafts(
          this.auth0UserId,
          sectionType,
        );

      // Find existing item (check drafts first, then active)
      const existingDraft = existingProfile.drafts.find(
        (d) => d.canonical_id === canonicalId,
      );
      const existingActive = existingProfile.active.find(
        (a) => a.canonical_id === canonicalId,
      );

      return (existingDraft?.data || existingActive?.data || {}) as Record<
        string,
        any
      >;
    } catch (error) {
      this.logger.warn(
        `Could not fetch existing data for ${canonicalId}:`,
        error,
      );
      return {};
    }
  }
}
