import { DynamicStructuredTool } from '@langchain/core/tools';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { SectionType } from '@prisma/client';

/**
 * Base class for metadata tools that use the versioning system
 * Provides common functionality for metadata operations on profile items
 */
export abstract class BaseMetadataTool extends DynamicStructuredTool {
  protected readonly profileVersionService: ProfileVersionService;
  protected readonly auth0UserId: string;

  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
    config: {
      name: string;
      description: string;
      schema: any;
    },
  ) {
    super({
      name: config.name,
      description: config.description,
      schema: config.schema,
      func: async (args: Record<string, unknown>): Promise<string> => {
        const result = await this.executeOperation(args);
        return JSON.stringify(result);
      },
    });

    this.profileVersionService = profileVersionService;
    this.auth0UserId = auth0UserId;
  }

  /**
   * Execute the metadata operation
   * Must be implemented by subclasses
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: any;
  }>;

  /**
   * Map section type string to Prisma SectionType enum
   */
  protected getSectionType(sectionType: string): SectionType {
    const mapping: Record<string, SectionType> = {
      aboutMe: SectionType.ABOUT_ME,
      skillsSummary: SectionType.SKILLS_SUMMARY,
      experience: SectionType.EXPERIENCE,
      education: SectionType.EDUCATION,
      projects: SectionType.PROJECTS,
      certifications: SectionType.CERTIFICATIONS,
      awards: SectionType.AWARDS,
      publications: SectionType.PUBLICATIONS,
      volunteer: SectionType.VOLUNTEER_EXPERIENCE,
    };

    const mapped = mapping[sectionType];
    if (!mapped) {
      throw new Error(`Unknown section type: ${sectionType}`);
    }
    return mapped;
  }
}
