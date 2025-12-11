import { z } from 'zod';
import { createEducationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
import { CreatorType } from '@prisma/client';

type EducationItem = z.infer<typeof createEducationSchema>;

// Typed version of ProfileItemVersion for internal use
type TypedProfileItemVersion = Omit<ProfileItemVersion, 'data'> & {
  data: EducationItem;
};

// Profile Item as sent to UI
interface UiProfileItem extends EducationItem {
  id: string;
  canonical_id: string;
  version: number;
}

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
    const { newItems } = schema.parse(args);

    const sectionType = this.getSectionType('education');
    const existingProfile =
      await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        sectionType,
      );

    // Map to typed versions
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
      const duplicate = this.findDuplicate(newItem, activeItems, draftItems);

      if (duplicate) {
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
        results.enhanced.push({
          ...(draftVersion.data as unknown as EducationItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        });
      } else {
        const transformedData = this.transformMetadataForStorage(newItem);
        const draftVersion =
          await this.profileVersionService.createDraftVersion({
            userId: this.auth0UserId,
            sectionType,
            data: transformedData,
            createdBy: CreatorType.AGENT,
          });
        results.created.push({
          ...(draftVersion.data as unknown as EducationItem),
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

  private findDuplicate(
    newItem: EducationItem,
    activeItems: TypedProfileItemVersion[],
    draftItems: TypedProfileItemVersion[],
  ): TypedProfileItemVersion | undefined {
    const allItems = [...activeItems, ...draftItems];

    return allItems.find((item) => {
      const data = item.data;
      return (
        data.institution_name?.toLowerCase() ===
          newItem.institution_name?.toLowerCase() &&
        data.degree_name?.toLowerCase() ===
          newItem.degree_name?.toLowerCase() &&
        data.field_of_study?.toLowerCase() ===
          newItem.field_of_study?.toLowerCase()
      );
    });
  }

  private mergeData(
    existing: EducationItem,
    newData: EducationItem,
  ): EducationItem {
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
