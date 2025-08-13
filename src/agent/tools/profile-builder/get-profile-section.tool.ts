import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../../profile-data/profile-data.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';

const sectionTypeSchema = z.enum([
  'aboutMe',
  'skillsSummary',
  'experience',
  'education',
  'projects',
  'skills',
  'certifications',
  'awards',
  'publications',
  'volunteerExperience',
]);

export class GetProfileSectionTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_profile_section',
      description:
        'Fetches complete data for any profile section. For single-record sections (aboutMe, skillsSummary), returns the single record or null. For multi-item sections, returns an array of all items with complete details. Use this when you need all data from a specific section.',
      schema: z.object({
        sectionType: sectionTypeSchema.describe(
          "The type of profile section to fetch. Options: 'aboutMe', 'skillsSummary', 'experience', 'education', 'projects', 'skills', 'certifications', 'awards', 'publications', 'volunteerExperience'",
        ),
      }),
      func: async ({ sectionType }) => {
        try {
          const sectionData = await this.profileDataService.getProfileSection(
            this.auth0UserId,
            sectionType as string,
          );

          if (!sectionData) {
            this.logger.log(
              `No ${sectionType} data found for user ${this.auth0UserId}`,
            );
            return `No ${sectionType} data found for this user.`;
          }

          const responseData: Record<string, unknown> = {
            sectionType,
            data: sectionData as
              | Record<string, unknown>
              | Record<string, unknown>[],
            isArray: Array.isArray(sectionData),
            itemCount: Array.isArray(sectionData) ? sectionData.length : 1,
          };

          return JSON.stringify(responseData);
        } catch (error) {
          const contextMessage = `Error in GetProfileSectionTool for user ${this.auth0UserId}, section ${sectionType}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve ${sectionType} section. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetProfileSectionTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }
}
