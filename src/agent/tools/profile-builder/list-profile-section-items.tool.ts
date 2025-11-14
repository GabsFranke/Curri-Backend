import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileDataService } from '../../../profile-data/profile-data.service';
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

export class ListProfileSectionItemsTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'list_profile_section_items',
      description:
        'Lists summary data for items in any multi-item profile section. Returns an array of summary information including id, title/name, dates, and display order for each item in the specified section. Useful for getting an overview before fetching detailed item data.',
      schema: z.object({
        sectionType: sectionTypeSchema.describe(
          "The type of profile section to list. Options: 'experience', 'education', 'projects', 'skills', 'certifications', 'awards', 'publications', 'volunteerExperience'",
        ),
      }),
      func: async ({ sectionType }) => {
        try {
          const sectionData = await this.profileDataService.getProfileSection(
            this.auth0UserId,
            sectionType as string,
          );

          if (!sectionData || !Array.isArray(sectionData)) {
            this.logger.log(
              `No ${sectionType} data found for user ${this.auth0UserId}`,
            );
            return `No ${sectionType} data found for this user.`;
          }

          // Create summary data based on section type
          const summaryData = (
            sectionData as unknown as Array<Record<string, unknown>>
          ).map((item) => {
            const baseInfo = {
              id: item.id as string,
              displayOrder: item.display_order as number,
              createdAt: item.created_at as Date,
              updatedAt: item.updated_at as Date,
            };

            switch (sectionType) {
              case 'experience':
                return {
                  ...baseInfo,
                  title: `${item.job_title as string} at ${item.company_name as string}`,
                  jobTitle: item.job_title as string,
                  companyName: item.company_name as string,
                  location: item.location as string | undefined,
                  startDate: item.start_date as Date | undefined,
                  endDate: item.end_date as Date | undefined,
                };
              case 'education':
                return {
                  ...baseInfo,
                  title: `${(item.degree_name as string) || 'Degree'} at ${item.institution_name as string}`,
                  institutionName: item.institution_name as string,
                  degreeName: item.degree_name as string | undefined,
                  fieldOfStudy: item.field_of_study as string | undefined,
                  startDate: item.start_date as Date | undefined,
                  endDate: item.end_date as Date | undefined,
                };
              case 'projects':
                return {
                  ...baseInfo,
                  title: item.project_name as string,
                  projectName: item.project_name as string,
                  role: item.role as string | undefined,
                  projectUrl: item.project_url as string | undefined,
                };
              case 'skills':
                return {
                  ...baseInfo,
                  title: item.skill_name as string,
                  skillName: item.skill_name as string,
                  category: item.category as string | undefined,
                  proficiency: item.proficiency as string | undefined,
                };
              case 'certifications':
                return {
                  ...baseInfo,
                  title: `${item.name as string} - ${item.issuing_organization as string}`,
                  name: item.name as string,
                  issuingOrganization: item.issuing_organization as string,
                  issueDate: item.issue_date as Date | undefined,
                  expirationDate: item.expiration_date as Date | undefined,
                };
              case 'awards':
                return {
                  ...baseInfo,
                  title: item.title as string,
                  awarder: item.awarder as string | undefined,
                  date: item.date as Date | undefined,
                };
              case 'publications':
                return {
                  ...baseInfo,
                  title: item.title as string,
                  publisher: item.publisher as string | undefined,
                  publicationDate: item.publication_date as Date | undefined,
                  url: item.url as string | undefined,
                };
              case 'volunteerExperience':
                return {
                  ...baseInfo,
                  title: `${item.role as string} at ${item.organization as string}`,
                  organization: item.organization as string,
                  role: item.role as string,
                  cause: item.cause as string | undefined,
                  startDate: item.start_date as Date | undefined,
                  endDate: item.end_date as Date | undefined,
                };
              default:
                return baseInfo;
            }
          });

          const responseData: Record<string, unknown> = {
            sectionType,
            itemCount: summaryData.length,
            items: summaryData as Record<string, unknown>[],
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
}
