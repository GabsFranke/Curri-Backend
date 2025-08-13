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

export class ListProfileSectionTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private profileDataService: ProfileDataService,
    private auth0UserId: string,
  ) {
    super({
      name: 'list_profile_section',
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
            sectionType,
          );

          if (!sectionData || !Array.isArray(sectionData)) {
            this.logger.log(
              `No ${sectionType} data found for user ${this.auth0UserId}`,
            );
            return `No ${sectionType} data found for this user.`;
          }

          // Create summary data based on section type
          const summaryData = sectionData.map((item: any) => {
            const baseInfo = {
              id: item.id,
              displayOrder: item.display_order,
              createdAt: item.created_at,
              updatedAt: item.updated_at,
            };

            switch (sectionType) {
              case 'experience':
                return {
                  ...baseInfo,
                  title: `${item.job_title} at ${item.company_name}`,
                  jobTitle: item.job_title,
                  companyName: item.company_name,
                  location: item.location,
                  startDate: item.start_date,
                  endDate: item.end_date,
                };
              case 'education':
                return {
                  ...baseInfo,
                  title: `${item.degree_name || 'Degree'} at ${item.institution_name}`,
                  institutionName: item.institution_name,
                  degreeName: item.degree_name,
                  fieldOfStudy: item.field_of_study,
                  startDate: item.start_date,
                  endDate: item.end_date,
                };
              case 'projects':
                return {
                  ...baseInfo,
                  title: item.project_name,
                  projectName: item.project_name,
                  role: item.role,
                  projectUrl: item.project_url,
                };
              case 'skills':
                return {
                  ...baseInfo,
                  title: item.skill_name,
                  skillName: item.skill_name,
                  category: item.category,
                  proficiency: item.proficiency,
                };
              case 'certifications':
                return {
                  ...baseInfo,
                  title: `${item.name} - ${item.issuing_organization}`,
                  name: item.name,
                  issuingOrganization: item.issuing_organization,
                  issueDate: item.issue_date,
                  expirationDate: item.expiration_date,
                };
              case 'awards':
                return {
                  ...baseInfo,
                  title: item.title,
                  awarder: item.awarder,
                  date: item.date,
                };
              case 'publications':
                return {
                  ...baseInfo,
                  title: item.title,
                  publisher: item.publisher,
                  publicationDate: item.publication_date,
                  url: item.url,
                };
              case 'volunteerExperience':
                return {
                  ...baseInfo,
                  title: `${item.role} at ${item.organization}`,
                  organization: item.organization,
                  role: item.role,
                  cause: item.cause,
                  startDate: item.start_date,
                  endDate: item.end_date,
                };
              default:
                return baseInfo;
            }
          });

          return JSON.stringify({
            sectionType,
            itemCount: summaryData.length,
            items: summaryData,
          });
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
    this.logger.setContext(ListProfileSectionTool.name);
    this.logger.setPath('agent/tools/profile-builder');
  }
}
