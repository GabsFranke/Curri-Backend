import { z } from 'zod';
import { createExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
import { CreatorType } from '@prisma/client';

const schema = z.object({
  newItems: z
    .array(createExperienceSchema)
    .describe('An array of new work experience objects to add.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your work experience at TechCorp"',
    ),
});

type ExperienceItem = z.infer<typeof createExperienceSchema>;

// Typed version of ProfileItemVersion with specific data type
type TypedProfileItemVersion = Omit<ProfileItemVersion, 'data'> & {
  data: ExperienceItem;
};

// Profile Item as sent to UI (flattened)
interface UiProfileItem extends ExperienceItem {
  id: string;
  canonical_id: string;
  version: number;
}

export class AddNewExperienceDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'add_new_experience_data_tool',
      description: `Adds one or more new work experience entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { newItems } = schema.parse(args);

    // Get existing profile (active + drafts) for deduplication
    const sectionType = this.getSectionType('experience');
    const existingProfile =
      await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        sectionType,
      );

    // Cast to typed version for internal usage, assuming data matches schema
    // We trust the service returns valid structure, but essentially 'data' is unknown until cast
    const activeItems = existingProfile.active.map(
      (item) => item as unknown as TypedProfileItemVersion,
    );
    const draftItems = existingProfile.drafts.map(
      (item) => item as unknown as TypedProfileItemVersion,
    );

    const results = {
      created: [] as UiProfileItem[],
      enhanced: [] as UiProfileItem[],
      skipped: [] as UiProfileItem[],
    };

    for (const newItem of newItems) {
      // Check for duplicates
      const duplicate = this.findDuplicate(newItem, activeItems, draftItems);

      if (duplicate) {
        // Enhance existing item by creating a draft version
        const enhancedData = this.mergeData(duplicate.data, newItem);
        const transformedData = this.transformMetadataForStorage(enhancedData);
        const draftVersion =
          await this.profileVersionService.createDraftVersion({
            userId: this.auth0UserId,
            sectionType,
            data: transformedData,
            createdBy: CreatorType.AGENT,
            canonicalId: duplicate.canonical_id,
          });

        const enhancedItem: UiProfileItem = {
          ...(draftVersion.data as unknown as ExperienceItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        };
        results.enhanced.push(enhancedItem);
      } else {
        // Create new draft
        const transformedData = this.transformMetadataForStorage(newItem);
        const draftVersion =
          await this.profileVersionService.createDraftVersion({
            userId: this.auth0UserId,
            sectionType,
            data: transformedData,
            createdBy: CreatorType.AGENT,
          });
        const createdItem: UiProfileItem = {
          ...(draftVersion.data as unknown as ExperienceItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        };
        results.created.push(createdItem);
      }
    }

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'experience',
      created: results.created,
      enhanced: results.enhanced,
      skipped: results.skipped,
    });

    const summary = `Created ${results.created.length} new experience draft(s), enhanced ${results.enhanced.length} existing item(s), skipped ${results.skipped.length} duplicate(s).`;

    return {
      summary,
      uiAction,
    };
  }

  /**
   * Find duplicate experience item based on company and job title
   */
  private findDuplicate(
    newItem: ExperienceItem,
    activeItems: TypedProfileItemVersion[],
    draftItems: TypedProfileItemVersion[],
  ): TypedProfileItemVersion | undefined {
    const allItems = [...activeItems, ...draftItems];

    return allItems.find((item) => {
      const existingCompany = item.data.company_name?.toLowerCase();
      const newCompany = newItem.company_name?.toLowerCase();
      const existingTitle = item.data.job_title?.toLowerCase();
      const newTitle = newItem.job_title?.toLowerCase();

      return existingCompany === newCompany && existingTitle === newTitle;
    });
  }

  /**
   * Merge new data with existing data
   * Combines highlights and updates fields
   */
  private mergeData(
    existing: ExperienceItem,
    newData: ExperienceItem,
  ): ExperienceItem {
    return {
      ...existing,
      ...newData,
      highlights: [
        ...(existing.highlights || []),
        ...(newData.highlights || []),
      ].filter((h, i, arr) => arr.indexOf(h) === i), // Remove duplicates
    };
  }
}
