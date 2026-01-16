import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { SectionType } from '@prisma/client';

export class GetAboutMeTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileVersionService: ProfileVersionService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_about_me',
      description:
        "Fetches the user's active About Me profile section, including personal information, description, metadata, highlights, and contact links. Returns the current active version. Returns null if no About Me data exists for the user.\n\nProvide a user_facing_msg parameter to display a clear message to the user.",
      schema: z.object({
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Include specific context to help users understand the action. Example: "Retrieving your personal information"',
          ),
      }),
      func: async () => {
        try {
          const aboutMeData = await this.profileVersionService.getActiveProfile(
            this.auth0UserId,
            SectionType.ABOUT_ME,
          );

          if (!aboutMeData || aboutMeData.length === 0) {
            this.logger.log(
              `No About Me data found for user ${this.auth0UserId}`,
            );
            return 'No About Me data found for this user.';
          }

          // About Me is a single-item section, so return the first (and only) item's data
          const data = aboutMeData[0].data;
          const aboutMe = {
            ...(typeof data === 'object' && data !== null
              ? (data as Record<string, unknown>)
              : {}),
            canonical_id: aboutMeData[0].canonical_id,
            version: aboutMeData[0].version,
            created_at: aboutMeData[0].created_at,
            created_by: aboutMeData[0].created_by,
          };

          return JSON.stringify(aboutMe);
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
