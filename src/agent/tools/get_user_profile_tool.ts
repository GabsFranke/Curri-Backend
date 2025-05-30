import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../profile-data/profile-data.service'; // Adjust path as needed

export class GetUserProfileTool extends DynamicStructuredTool {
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
            return 'User profile not found.';
          }
          return JSON.stringify(userProfile);
        } catch (error) {
          console.error('Error in get_user_profile_tool:', error);
          return 'Error: Could not retrieve user profile.';
        }
      },
    });
  }
}
