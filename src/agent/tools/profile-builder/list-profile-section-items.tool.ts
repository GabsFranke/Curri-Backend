import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { SectionType } from '@prisma/client';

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

export class ListProfileSectionItemsTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileVersionService: ProfileVersionService,
    private auth0UserId: string,
  ) {
    super({
      name: 'list_profile_section_items',
      description:
        'Lists summary data for items in any multi-item profile section. Returns an array of summary information including canonical_id, title/name, dates, status, and version for each item in the specified section. By default returns only active items, but can optionally include draft items. Useful for getting an overview before fetching detailed item data.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: z.object({
        sectionType: sectionTypeSchema.describe(
          "The type of profile section to list. Options: 'experience', 'education', 'projects', 'skills', 'certifications', 'awards', 'publications', 'volunteerExperience'",
        ),
        includeDrafts: z
          .boolean()
          .optional()
          .describe(
            'Whether to include draft items in addition to active items. Set to true when checking for duplicates. Defaults to false.',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. Include specific context (e.g., section names) to help users understand the action. Example: "Listing your education history"',
          ),
      }),
      func: async ({ sectionType, includeDrafts = false }) => {
        try {
          const prismaSection = this.mapSectionTypeToPrisma(
            sectionType as string,
          );

          let items: Array<{
            canonical_id: string;
            version: number;
            status: string;
            created_by: string;
            created_at: Date;
            data: unknown;
            section_type: string;
          }>;

          if (includeDrafts) {
            // Get both active and draft items
            const profileWithDrafts =
              await this.profileVersionService.getProfileWithDrafts(
                this.auth0UserId,
                prismaSection,
              );
            items = [...profileWithDrafts.active, ...profileWithDrafts.drafts];
          } else {
            // Get only active items
            items = await this.profileVersionService.getActiveProfile(
              this.auth0UserId,
              prismaSection,
            );
          }

          if (!items || items.length === 0) {
            this.logger.log(
              `No ${sectionType} data found for user ${this.auth0UserId}`,
            );
            return `No ${sectionType} data found for this user.`;
          }

          // Create summary data based on section type
          const summaryData = items.map((item) => {
            const itemData = item.data as Record<string, unknown>;
            const baseInfo = {
              canonical_id: item.canonical_id,
              version: item.version,
              status: item.status,
              created_by: item.created_by,
              created_at: item.created_at,
            };

            switch (sectionType) {
              case 'experience':
                return {
                  ...baseInfo,
                  title: `${itemData.job_title as string} at ${itemData.company_name as string}`,
                  jobTitle: itemData.job_title as string,
                  companyName: itemData.company_name as string,
                  location: itemData.location as string | undefined,
                  startDate: itemData.start_date as Date | undefined,
                  endDate: itemData.end_date as Date | undefined,
                };
              case 'education':
                return {
                  ...baseInfo,
                  title: `${(itemData.degree_name as string) || 'Degree'} at ${itemData.institution_name as string}`,
                  institutionName: itemData.institution_name as string,
                  degreeName: itemData.degree_name as string | undefined,
                  fieldOfStudy: itemData.field_of_study as string | undefined,
                  startDate: itemData.start_date as Date | undefined,
                  endDate: itemData.end_date as Date | undefined,
                };
              case 'projects':
                return {
                  ...baseInfo,
                  title: itemData.project_name as string,
                  projectName: itemData.project_name as string,
                  role: itemData.role as string | undefined,
                  projectUrl: itemData.project_url as string | undefined,
                };
              case 'skills':
                return {
                  ...baseInfo,
                  title: itemData.skill_name as string,
                  skillName: itemData.skill_name as string,
                  category: itemData.category as string | undefined,
                  proficiency: itemData.proficiency as string | undefined,
                };
              case 'certifications':
                return {
                  ...baseInfo,
                  title: `${itemData.name as string} - ${itemData.issuing_organization as string}`,
                  name: itemData.name as string,
                  issuingOrganization: itemData.issuing_organization as string,
                  issueDate: itemData.issue_date as Date | undefined,
                  expirationDate: itemData.expiration_date as Date | undefined,
                };
              case 'awards':
                return {
                  ...baseInfo,
                  title: itemData.title as string,
                  awarder: itemData.awarder as string | undefined,
                  date: itemData.date as Date | undefined,
                };
              case 'publications':
                return {
                  ...baseInfo,
                  title: itemData.title as string,
                  publisher: itemData.publisher as string | undefined,
                  publicationDate: itemData.publication_date as
                    | Date
                    | undefined,
                  url: itemData.url as string | undefined,
                };
              case 'volunteerExperience':
                return {
                  ...baseInfo,
                  title: `${itemData.role as string} at ${itemData.organization as string}`,
                  organization: itemData.organization as string,
                  role: itemData.role as string,
                  cause: itemData.cause as string | undefined,
                  startDate: itemData.start_date as Date | undefined,
                  endDate: itemData.end_date as Date | undefined,
                };
              default:
                return baseInfo;
            }
          });

          const responseData: Record<string, unknown> = {
            sectionType,
            itemCount: summaryData.length,
            items: summaryData as Record<string, unknown>[],
            includedDrafts: includeDrafts,
          };

          return JSON.stringify(responseData);
        } catch (error) {
          const contextMessage = `Error in ListProfileSectionTool for user ${this.auth0UserId}, section ${sectionType}`;
          const errorMessage = getErrorMessage(error, contextMessage);
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Could not retrieve ${sectionType} list. Details: ${getErrorMessage(error)}`;
        }
      },
    });
    this.logger.setContext(ListProfileSectionItemsTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }

  private mapSectionTypeToPrisma(sectionType: string): SectionType {
    const mapping: Record<string, SectionType> = {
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
