import { z } from 'zod';
import { aboutMeSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const schema = aboutMeSchema.extend({
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your personal information"',
    ),
});

type AboutMeItem = z.infer<typeof aboutMeSchema>;

export class UpdateAboutMeDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'update_about_me_data_tool',
      description: `Upserts the user's core profile information (About Me section).`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const data = schema.parse(args);

    // Get existing data (draft takes priority over active)
    const existingData =
      (await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'ABOUT_ME',
      )) || {};

    // Check for existing draft
    const existingProfile =
      await this.profileVersionService.getProfileWithDrafts(
        this.auth0UserId,
        this.getSectionType('aboutMe'),
      );
    const existingDraft = existingProfile.drafts.find(
      (d) => d.canonical_id === `about_me-${this.auth0UserId}`,
    );

    // Use draft data if it exists, otherwise use active data
    // Cast to AboutMeItem to avoid 'any'
    const baseData = (existingDraft?.data ||
      existingData) as unknown as AboutMeItem;

    // Merge updated data with existing data (metadata keys are merged, not replaced)
    const mergedData = this.mergeProfileData(baseData, data);

    // Transform metadata from array to object format
    const transformedData = this.transformMetadataForStorage(mergedData);

    // Create draft version for single-item section
    const draftVersion =
      await this.profileVersionService.updateSingleItemSection({
        userId: this.auth0UserId,
        sectionType: 'ABOUT_ME',
        data: transformedData,
        createdBy: CreatorType.AGENT,
      });

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'aboutMe',
      updated: [
        {
          ...(draftVersion.data as unknown as AboutMeItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        },
      ],
    });

    const summary = `Successfully created draft for About Me section.`;

    return {
      summary,
      uiAction,
    };
  }
}
