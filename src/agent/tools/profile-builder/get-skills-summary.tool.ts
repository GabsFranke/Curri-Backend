import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { SectionType } from '@prisma/client';

export class GetSkillsSummaryTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileVersionService: ProfileVersionService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_skills_summary',
      description:
        "Fetches the user's active Skills Summary profile section, including description, metadata, and highlights. Returns the current active version. Returns null if no Skills Summary data exists for the user.\n\nProvide a user_facing_msg parameter to display a clear message to the user.",
      schema: z.object({
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Include specific context to help users understand the action. Example: "Retrieving your skills summary"',
          ),
      }),
      func: async () => {
        try {
          const skillsSummaryData =
            await this.profileVersionService.getActiveProfile(
              this.auth0UserId,
              SectionType.SKILLS_SUMMARY,
            );

          if (!skillsSummaryData || skillsSummaryData.length === 0) {
            this.logger.log(
              `No Skills Summary data found for user ${this.auth0UserId}`,
            );
            return 'No Skills Summary data found for this user.';
          }

          // Skills Summary is a single-item section, so return the first (and only) item's data
          const data = skillsSummaryData[0].data;
          const skillsSummary = {
            ...(typeof data === 'object' && data !== null
              ? (data as Record<string, unknown>)
              : {}),
            canonical_id: skillsSummaryData[0].canonical_id,
            version: skillsSummaryData[0].version,
            created_at: skillsSummaryData[0].created_at,
            created_by: skillsSummaryData[0].created_by,
          };

          return JSON.stringify(skillsSummary);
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
