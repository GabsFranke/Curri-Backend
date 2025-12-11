import { z } from 'zod';
import { createProjectSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const schema = z.object({
  newItems: z
    .array(createProjectSchema)
    .describe('An array of new project objects to add.'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding your project: E-commerce Platform"',
    ),
});

type ProjectItem = z.infer<typeof createProjectSchema>;

// Profile Item as stored in DB (nested data)
interface DbProfileItem {
  id: string;
  canonical_id: string;
  version: number;
  data: ProjectItem & Record<string, unknown>;
  [key: string]: unknown;
}

// Profile Item as sent to UI (flattened)
interface UiProfileItem extends ProjectItem {
  id: string;
  canonical_id: string;
  version: number;
  [key: string]: unknown;
}

export class AddNewProjectsDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'add_new_projects_data_tool',
      description: `Adds one or more new projects to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { newItems } = args as z.infer<typeof schema>;

    const sectionType = this.getSectionType('projects');
    const existingProfile =
      (await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        sectionType,
      )) as unknown as { active: DbProfileItem[]; drafts: DbProfileItem[] };

    const results = {
      created: [] as UiProfileItem[],
      enhanced: [] as UiProfileItem[],
      skipped: [] as UiProfileItem[],
    };

    for (const newItem of newItems) {
      const duplicate = this.findDuplicate(newItem, existingProfile);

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
          ...(draftVersion.data as unknown as ProjectItem),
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
          ...(draftVersion.data as unknown as ProjectItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        });
      }
    }

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'projects',
      created: results.created,
      enhanced: results.enhanced,
      skipped: results.skipped,
    });

    const summary = `Created ${results.created.length} new project draft(s), enhanced ${results.enhanced.length} existing item(s), skipped ${results.skipped.length} duplicate(s).`;

    return {
      summary,
      uiAction,
    };
  }

  private findDuplicate(
    newItem: ProjectItem,
    existingProfile: { active: DbProfileItem[]; drafts: DbProfileItem[] },
  ): DbProfileItem | undefined {
    const allItems = [...existingProfile.active, ...existingProfile.drafts];

    return allItems.find(
      (item) =>
        item.data.project_name?.toLowerCase() ===
        newItem.project_name?.toLowerCase(),
    );
  }

  private mergeData(existing: ProjectItem, newData: ProjectItem): ProjectItem {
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
