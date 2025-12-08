import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { SectionType } from '@prisma/client';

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
    private profileVersionService: ProfileVersionService,
    private auth0UserId: string,
  ) {
    super({
      name: 'get_profile_section',
      description:
        'Fetches complete data for any profile section. For single-record sections (aboutMe, skillsSummary), returns the active single record or null. For multi-item sections, returns an array of all items with complete details. By default returns only active items, but can optionally include draft items to avoid creating duplicates. Use this when you need all data from a specific section.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: z.object({
        sectionType: sectionTypeSchema.describe(
          "The type of profile section to fetch. Options: 'aboutMe', 'skillsSummary', 'experience', 'education', 'projects', 'skills', 'certifications', 'awards', 'publications', 'volunteerExperience'",
        ),
        includeDrafts: z
          .boolean()
          .optional()
          .describe(
            'Whether to include draft items in addition to active items. Set to true when checking for duplicates before creating new items. Defaults to false.',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Include specific context (e.g., section names) to help users understand the action. Example: "Retrieving your work experience"',
          ),
      }),
      func: async ({ sectionType, includeDrafts = false }) => {
        try {
          const prismaSection = this.mapSectionTypeToPrisma(
            sectionType as string,
          );

          let sectionData: unknown;

          if (includeDrafts) {
            // Get both active and draft items
            const profileWithDrafts =
              await this.profileVersionService.getProfileWithDrafts(
                this.auth0UserId,
                prismaSection,
              );

            // Combine active and draft items
            const allItems = [
              ...profileWithDrafts.active,
              ...profileWithDrafts.drafts,
            ];

            if (allItems.length === 0) {
              this.logger.log(
                `No ${sectionType} data found for user ${this.auth0UserId}`,
              );
              return `No ${sectionType} data found for this user.`;
            }

            // For single-item sections, return the first item (prefer active)
            if (
              prismaSection === SectionType.ABOUT_ME ||
              prismaSection === SectionType.SKILLS_SUMMARY
            ) {
              const activeItem = allItems.find(
                (item) => item.status === 'ACTIVE',
              );
              const item = activeItem || allItems[0];
              const data = item.data;
              sectionData = {
                ...(typeof data === 'object' && data !== null
                  ? (data as Record<string, unknown>)
                  : {}),
                canonical_id: item.canonical_id,
                version: item.version,
                status: item.status,
                created_by: item.created_by,
                created_at: item.created_at,
              };
            } else {
              // For list sections, return all items
              sectionData = allItems.map((item) => {
                const data = item.data;
                return {
                  ...(typeof data === 'object' && data !== null
                    ? (data as Record<string, unknown>)
                    : {}),
                  canonical_id: item.canonical_id,
                  version: item.version,
                  status: item.status,
                  created_by: item.created_by,
                  created_at: item.created_at,
                };
              });
            }
          } else {
            // Get only active items
            const activeItems =
              await this.profileVersionService.getActiveProfile(
                this.auth0UserId,
                prismaSection,
              );

            if (!activeItems || activeItems.length === 0) {
              this.logger.log(
                `No ${sectionType} data found for user ${this.auth0UserId}`,
              );
              return `No ${sectionType} data found for this user.`;
            }

            // For single-item sections, return the first (and only) item
            if (
              prismaSection === SectionType.ABOUT_ME ||
              prismaSection === SectionType.SKILLS_SUMMARY
            ) {
              const data = activeItems[0].data;
              sectionData = {
                ...(typeof data === 'object' && data !== null
                  ? (data as Record<string, unknown>)
                  : {}),
                canonical_id: activeItems[0].canonical_id,
                version: activeItems[0].version,
                created_at: activeItems[0].created_at,
                created_by: activeItems[0].created_by,
              };
            } else {
              // For list sections, return all items
              sectionData = activeItems.map((item) => {
                const data = item.data;
                return {
                  ...(typeof data === 'object' && data !== null
                    ? (data as Record<string, unknown>)
                    : {}),
                  canonical_id: item.canonical_id,
                  version: item.version,
                  created_at: item.created_at,
                  created_by: item.created_by,
                };
              });
            }
          }

          const responseData: Record<string, unknown> = {
            sectionType,
            data: sectionData,
            isArray: Array.isArray(sectionData),
            itemCount: Array.isArray(sectionData) ? sectionData.length : 1,
            includedDrafts: includeDrafts,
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

  private mapSectionTypeToPrisma(sectionType: string): SectionType {
    const mapping: Record<string, SectionType> = {
      aboutMe: SectionType.ABOUT_ME,
      skillsSummary: SectionType.SKILLS_SUMMARY,
      experience: SectionType.EXPERIENCE,
      education: SectionType.EDUCATION,
      skills: SectionType.SKILLS,
      projects: SectionType.PROJECTS,
      certifications: SectionType.CERTIFICATIONS,
      awards: SectionType.AWARDS,
      publications: SectionType.PUBLICATIONS,
      volunteerExperience: SectionType.VOLUNTEER_EXPERIENCE,
    };
    return mapping[sectionType] || SectionType.EXPERIENCE;
  }
}
