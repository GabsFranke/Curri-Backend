import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../../profile-data/profile-data.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';

export class GetAboutMeTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_about_me',
      description:
        "Fetches the user's About Me profile section, including personal information, description, metadata, highlights, and contact links. Returns null if no About Me data exists for the user.",
      schema: z.object({}), // No input parameters
      func: async () => {
        try {
          const aboutMeData = await this.profileDataService.getProfileSection(
            this.auth0UserId,
            'aboutMe',
          );

          if (!aboutMeData) {
            this.logger.log(
              `No About Me data found for user ${this.auth0UserId}`,
            );
            return 'No About Me data found for this user.';
          }

          return JSON.stringify(aboutMeData);
        } catch (error) {
          const contextMessage = `Error in GetAboutMeTool for user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve About Me data. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetAboutMeTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }
}
