import { z } from 'zod';
import { createEducationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const schema = z.object({
  newItems: z
    .array(createEducationSchema)
    .describe('An array of new education objects to add.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your education at Stanford University"',
    ),
});

export class AddNewEducationDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'add_new_education_data_tool',
      description: `Adds one or more new education entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { newItems } = args as z.infer<typeof schema>;

    const sectionType = this.getSectionType('education');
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
      const duplicate = this.findDuplicate(newItem, existingProfile);

      if (duplicate) {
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
      section: 'education',
      created: results.created,
      enhanced: results.enhanced,
      skipped: results.skipped,
    });

    const summary = `Created ${results.created.length} new education draft(s), enhanced ${results.enhanced.length} existing item(s), skipped ${results.skipped.length} duplicate(s).`;

    return {
      summary,
      uiAction,
    };
  }

  private findDuplicate(newItem: any, existingProfile: any): any | null {
    const allItems = [...existingProfile.active, ...existingProfile.drafts];

    return allItems.find(
      (item) =>
        item.data.institution_name?.toLowerCase() ===
          newItem.institution_name?.toLowerCase() &&
        item.data.degree_name?.toLowerCase() ===
          newItem.degree_name?.toLowerCase() &&
        item.data.field_of_study?.toLowerCase() ===
          newItem.field_of_study?.toLowerCase(),
    );
  }

  private mergeData(existing: any, newData: any): any {
    return {
      ...existing,
      ...newData,
      highlights: [
        ...(existing.highlights || []),
        ...(newData.highlights || []),
      ].filter((h, i, arr) => arr.indexOf(h) === i),
    };
  }
}
