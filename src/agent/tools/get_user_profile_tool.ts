import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../profile-data/profile-version.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';
import { SectionType } from '@prisma/client';
import { getLatestDraftPerCanonicalId } from './profile-builder/profile-version-utils';

export class GetUserProfileTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileVersionService: ProfileVersionService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_user_profile',
      description:
        "Fetches the complete professional profile data for the current user, including active items and the latest pending draft for each item (if any). This includes their 'About Me' section, all work experiences, education history, skills, projects, certifications, awards, publications, and volunteer experience. Returns active items plus the most recent draft per item to help avoid creating duplicates while keeping the data clean. Use this tool when you need comprehensive background information about the user to generate or significantly update a CV, especially for an initial draft. This tool takes no input parameters.\n\nProvide a user_facing_msg parameter to display a clear message to the user.",
      schema: z.object({
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Retrieving your complete profile data"',
          ),
      }),
      func: async (args: { user_facing_msg?: string }) => {
        const userFacingMsg = args.user_facing_msg;

        try {
          // Get profile with drafts to see pending changes
          const profileWithDrafts =
            await this.profileVersionService.getProfileWithDrafts(
              this.auth0UserId,
            );

          // Build a complete profile structure with active items + latest drafts
          const userProfile: Record<string, unknown> = {
            aboutMe: null,
            skillsSummary: null,
            experience: [],
            education: [],
            skills: [],
            projects: [],
            certifications: [],
            awards: [],
            publications: [],
            volunteerExperience: [],
          };

          // Combine active items with latest draft per canonical_id (exclude superseded)
          const latestDrafts = getLatestDraftPerCanonicalId(
            profileWithDrafts.drafts,
          );
          const allItems = [...profileWithDrafts.active, ...latestDrafts];

          // Group items by section type
          for (const item of allItems) {
            const sectionKey = this.getSectionKey(item.section_type);
            const data = item.data;
            const itemData = {
              ...(typeof data === 'object' && data !== null
                ? (data as Record<string, unknown>)
                : {}),
              canonical_id: item.canonical_id,
              version: item.version,
              status: item.status,
              created_by: item.created_by,
              created_at: item.created_at,
            };

            if (item.section_type === SectionType.ABOUT_ME) {
              // For single-item sections, prefer active over draft
              if (!userProfile.aboutMe || item.status === 'ACTIVE') {
                userProfile.aboutMe = itemData;
              }
            } else if (item.section_type === SectionType.SKILLS_SUMMARY) {
              if (!userProfile.skillsSummary || item.status === 'ACTIVE') {
                userProfile.skillsSummary = itemData;
              }
            } else {
              // For list sections, include all items (both active and latest drafts)
              const sectionArray = userProfile[sectionKey];
              if (Array.isArray(sectionArray)) {
                sectionArray.push(itemData);
              }
            }
          }

          if (!allItems.length) {
            this.logger.warn(
              `No profile data found for user ${this.auth0UserId} in GetUserProfileTool.`,
            );
            return JSON.stringify({
              error:
                'User profile not found. Please ensure your profile is complete.',
              user_facing_msg: userFacingMsg,
            });
          }

          return JSON.stringify({
            ...userProfile,
            user_facing_msg: userFacingMsg,
          });
        } catch (error) {
          const contextMessage = `Error in GetUserProfileTool for user ${this.auth0UserId}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          // Return a user-friendly error message for the agent
          return JSON.stringify({
            error: `Could not retrieve user profile. Details: ${getErrorMessage(error)}`,
            user_facing_msg: userFacingMsg,
          });
        }
      },
    });
    this.logger.setContext(GetUserProfileTool.name);
    this.logger.setPath('agent/tools');
  }

  private getSectionKey(sectionType: SectionType): string {
    const mapping: Record<string, string> = {
      ABOUT_ME: 'aboutMe',
      SKILLS_SUMMARY: 'skillsSummary',
      EXPERIENCE: 'experience',
      EDUCATION: 'education',
      SKILLS: 'skills',
      PROJECTS: 'projects',
      CERTIFICATIONS: 'certifications',
      AWARDS: 'awards',
      PUBLICATIONS: 'publications',
      VOLUNTEER_EXPERIENCE: 'volunteerExperience',
    };
    return mapping[sectionType] || sectionType.toLowerCase();
  }
}
