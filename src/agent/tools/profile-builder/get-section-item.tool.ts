import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../../profile-data/profile-data.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';

const sectionTypeSchema = z.enum([
  'experience',
  'education',
  'projects',
  'skills',
  'certifications',
  'awards',
  'publications',
  'volunteerExperience',
]);

export class GetSectionItemTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_section_item',
      description:
        'Fetches complete data for a specific item from any multi-item profile section. Returns detailed information including metadata, highlights, and all fields for the specified item. Use this after getting the item ID from list_profile_section_items.',
      schema: z.object({
        sectionType: sectionTypeSchema.describe(
          "The type of profile section containing the item. Options: 'experience', 'education', 'projects', 'skills', 'certifications', 'awards', 'publications', 'volunteerExperience'",
        ),
        itemId: z
          .string()
          .describe(
            'The UUID of the specific item to fetch. Get this from list_profile_section_items results.',
          ),
      }),
      func: async ({ sectionType, itemId }) => {
        try {
          const itemData = await this.profileDataService.getSectionItem(
            this.auth0UserId,
            sectionType as string,
            itemId as string,
          );

          if (!itemData) {
            this.logger.log(
              `Item ${itemId} not found in ${sectionType} section for user ${this.auth0UserId}`,
            );
            return `Item with ID ${itemId} not found in ${sectionType} section for this user.`;
          }

          const responseData: Record<string, unknown> = {
            sectionType,
            itemId,
            itemData: itemData,
          };

          return JSON.stringify(responseData);
        } catch (error) {
          const contextMessage = `Error in GetSectionItemTool for user ${this.auth0UserId}, section ${sectionType}, item ${itemId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve ${sectionType} item ${itemId}. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetSectionItemTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }
}
