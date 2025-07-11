import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../../../profile-data/profile-data.service'; // Adjust path as needed
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';

export class GetUserProfileTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_user_profile',
      description:
        "Fetches the complete professional profile data for the current user. This includes their 'About Me' section, all work experiences, education history, skills, projects, certifications, awards, publications, and volunteer experience. Use this tool when you need comprehensive background information about the user to generate or significantly update a CV, especially for an initial draft. This tool takes no input parameters.",
      schema: z.object({}), // No input parameters from the LLM
      func: async () => {
        try {
          const userProfile = await this.profileDataService.getFullUserProfile(
            this.auth0UserId,
          );
          if (!userProfile) {
            // This case might be handled by the service throwing a NotFoundException,
            // which would be caught below. If not, this is a valid path.
            this.logger.warn(
              `User profile not found for user ${this.auth0UserId} in GetUserProfileTool.`,
            );
            return 'User profile not found. Please ensure your profile is complete.';
          }
          return JSON.stringify(userProfile);
        } catch (error) {
          const contextMessage = `Error in GetUserProfileTool for user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          // Return a user-friendly error message for the agent
          return `Error: Could not retrieve user profile. Details: ${getErrorMessage(error)}`; // Provide a simpler message to the agent
        }
      },
    });
    this.logger.setContext(GetUserProfileTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
