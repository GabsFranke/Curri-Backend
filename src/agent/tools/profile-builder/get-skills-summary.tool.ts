import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../../profile-data/profile-data.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';

export class GetSkillsSummaryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_skills_summary',
      description:
        "Fetches the user's Skills Summary profile section, including description, metadata, and highlights. Returns null if no Skills Summary data exists for the user.",
      schema: z.object({}), // No input parameters
      func: async () => {
        try {
          const skillsSummaryData =
            await this.profileDataService.getProfileSection(
              this.auth0UserId,
              'skillsSummary',
            );

          if (!skillsSummaryData) {
            this.logger.log(
              `No Skills Summary data found for user ${this.auth0UserId}`,
            );
            return 'No Skills Summary data found for this user.';
          }

          return JSON.stringify(skillsSummaryData);
        } catch (error) {
          const contextMessage = `Error in GetSkillsSummaryTool for user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve Skills Summary data. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetSkillsSummaryTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }
}
