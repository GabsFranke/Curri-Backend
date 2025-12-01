import { z } from 'zod';
import { createExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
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
    const { newItems } = args as z.infer<typeof schema>;

    // Get existing profile (active + drafts) for deduplication
    const sectionType = this.getSectionType('experience');
    const existingProfile =
      await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        sectionType,
      );

    const results = {
      created: [] as any[],
      enhanced: [] as any[],
      skipped: [] as any[],
    };

    for (const newItem of newItems) {
      // Check for duplicates
      const duplicate = this.findDuplicate(newItem, existingProfile);

      if (duplicate) {
        // Enhance existing item by creating a draft version
        const enhancedData = this.mergeData(duplicate.data, newItem);
        const draftVersion =
          await this.profileVersionService.createDraftVersion({
            userId: this.auth0UserId,
            sectionType,
            data: enhancedData,
            createdBy: CreatorType.AGENT,
            canonicalId: duplicate.canonical_id,
          });
        results.enhanced.push({
          ...draftVersion.data,
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        });
      } else {
        // Create new draft
        const draftVersion =
          await this.profileVersionService.createDraftVersion({
            userId: this.auth0UserId,
            sectionType,
            data: newItem,
            createdBy: CreatorType.AGENT,
          });
        results.created.push({
          ...draftVersion.data,
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        });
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
  private findDuplicate(newItem: any, existingProfile: any): any | null {
    const allItems = [...existingProfile.active, ...existingProfile.drafts];

    return allItems.find(
      (item) =>
        item.data.company_name?.toLowerCase() ===
          newItem.company_name?.toLowerCase() &&
        item.data.job_title?.toLowerCase() === newItem.job_title?.toLowerCase(),
    );
  }

  /**
   * Merge new data with existing data
   * Combines highlights and updates fields
   */
  private mergeData(existing: any, newData: any): any {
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
