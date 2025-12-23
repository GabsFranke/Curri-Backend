import { z } from 'zod';
import { skillsSummarySchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const schema = skillsSummarySchema.extend({
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your skills summary"',
    ),
});

export class UpdateSkillsSummaryDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'update_skills_summary_data_tool',
      description: `Upserts the user's skills summary section.`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const data = args as z.infer<typeof skillsSummarySchema>;

    // Get existing data (draft takes priority over active)
    const existingData =
      (await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'SKILLS_SUMMARY',
      )) || {};

    // Check for existing draft
    const existingProfile =
      await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        this.getSectionType('skillsSummary'),
      );
    const existingDraft = existingProfile.drafts.find(
      (d) => d.canonical_id === `skills_summary-${this.auth0UserId}`,
    );

    // Use draft data if it exists, otherwise use active data
    const baseDataRaw = existingDraft?.data || existingData;
    const baseData =
      typeof baseDataRaw === 'object' && baseDataRaw !== null
        ? (baseDataRaw as Record<string, unknown>)
        : {};

    // Merge updated data with existing data (metadata keys are merged, not replaced)
    const mergedData = this.mergeProfileData(baseData, data);

    // Transform metadata from array to object format
    const transformedData = this.transformMetadataForStorage(mergedData);

    // Create draft version for single-item section
    const draftVersion =
      await this.profileVersionService.updateSingleItemSection({
        userId: this.auth0UserId,
        sectionType: 'SKILLS_SUMMARY',
        data: transformedData,
        createdBy: CreatorType.AGENT,
      });

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'skillsSummary',
      updated: [
        {
          ...(typeof draftVersion.data === 'object' &&
          draftVersion.data !== null
            ? (draftVersion.data as Record<string, unknown>)
            : {}),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        },
      ],
    });

    const summary = `Successfully created draft for Skills Summary section.`;

    return {
      summary,
      uiAction,
    };
  }
}
