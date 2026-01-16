import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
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
    private profileVersionService: ProfileVersionService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_section_item',
      description:
        'Fetches complete data for a specific item from any multi-item profile section using its canonical_id. Returns detailed information including metadata, highlights, version info, and all fields for the specified item. Use this after getting the canonical_id from list_profile_section_items.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: z.object({
        sectionType: sectionTypeSchema.describe(
          "The type of profile section containing the item. Options: 'experience', 'education', 'projects', 'skills', 'certifications', 'awards', 'publications', 'volunteerExperience'",
        ),
        canonicalId: z
          .string()
          .describe(
            'The canonical_id of the specific item to fetch. Get this from list_profile_section_items results.',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Include specific context (e.g., section names, item titles) to help users understand the action. Example: "Retrieving details for your Software Engineer position"',
          ),
      }),
      func: async ({ sectionType, canonicalId }) => {
        try {
          // Get version history for this item
          const versions = await this.profileVersionService.getVersionHistory(
            canonicalId as string,
          );

          if (!versions || versions.length === 0) {
            this.logger.log(
              `Item ${canonicalId} not found in ${sectionType} section for user ${this.auth0UserId}`,
            );
            return `Item with canonical_id ${canonicalId} not found in ${sectionType} section for this user.`;
          }

          // Get the active version (or latest if no active)
          const activeVersion =
            versions.find((v) => v.status === 'ACTIVE') || versions[0];

          const data = activeVersion.data;
          const itemData = {
            ...(typeof data === 'object' && data !== null
              ? (data as Record<string, unknown>)
              : {}),
            canonical_id: activeVersion.canonical_id,
            version: activeVersion.version,
            status: activeVersion.status,
            created_by: activeVersion.created_by,
            created_at: activeVersion.created_at,
            user_approved: activeVersion.user_approved,
            user_edited: activeVersion.user_edited,
          };

          const responseData: Record<string, unknown> = {
            sectionType,
            canonicalId,
            itemData: itemData,
            versionCount: versions.length,
          };

          return JSON.stringify(responseData);
        } catch (error) {
          const contextMessage = `Error in GetSectionItemTool for user ${this.auth0UserId}, section ${sectionType}, item ${canonicalId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve ${sectionType} item ${canonicalId}. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(GetSectionItemTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }
}
