import { z } from 'zod';
import { createSkillSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { ProfileItemVersion } from '../../../profile-data/types/profile-version.types';
import { CreatorType } from '@prisma/client';

const schema = z.object({
  newItems: z
    .array(createSkillSchema)
    .describe('An array of new skill objects to add.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your technical skills"',
    ),
});

type SkillItem = z.infer<typeof createSkillSchema>;

// Typed version of ProfileItemVersion with specific data type
type TypedProfileItemVersion = Omit<ProfileItemVersion, 'data'> & {
  data: SkillItem;
};

// Profile Item as sent to UI (flattened)
interface UiProfileItem extends SkillItem {
  id: string;
  canonical_id: string;
  version: number;
}

export class AddNewSkillsDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'add_new_skills_data_tool',
      description: `Adds one or more new skills to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { newItems } = args as z.infer<typeof schema>;

    const sectionType = this.getSectionType('skills');
    const existingProfile =
      await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        sectionType,
      );

    // Cast to typed version for internal usage
    const activeItems = existingProfile.active as TypedProfileItemVersion[];
    const draftItems = existingProfile.drafts as TypedProfileItemVersion[];

    const results = {
      created: [] as UiProfileItem[],
      enhanced: [] as UiProfileItem[],
      skipped: [] as UiProfileItem[],
    };

    for (const newItem of newItems) {
      const duplicate = this.findDuplicate(newItem, activeItems, draftItems);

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
          ...(draftVersion.data as SkillItem),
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
          ...(draftVersion.data as SkillItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        });
      }
    }

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'skills',
      created: results.created,
      enhanced: results.enhanced,
      skipped: results.skipped,
    });

    const summary = `Created ${results.created.length} new skill draft(s), enhanced ${results.enhanced.length} existing item(s), skipped ${results.skipped.length} duplicate(s).`;

    return {
      summary,
      uiAction,
    };
  }

  private findDuplicate(
    newItem: SkillItem,
    activeItems: TypedProfileItemVersion[],
    draftItems: TypedProfileItemVersion[],
  ): TypedProfileItemVersion | undefined {
    const allItems = [...activeItems, ...draftItems];

    return allItems.find(
      (item) =>
        item.data.skill_name?.toLowerCase() ===
        newItem.skill_name?.toLowerCase(),
    );
  }

  private mergeData(existing: SkillItem, newData: SkillItem): SkillItem {
    return {
      ...existing,
      ...newData,
    };
  }
}
