import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const bulkUpdateAboutMeMetadataSchema = z.object({
  metadata: z
    .record(z.unknown())
    .describe('Metadata object with key-value pairs to update in About Me'),
});

export class BulkUpdateAboutMeMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_update_about_me_metadata_tool',
      description:
        'Update metadata fields in the About Me section. Metadata is a JSON object that can store additional structured information.',
      schema: bulkUpdateAboutMeMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { metadata } = args as z.infer<
      typeof bulkUpdateAboutMeMetadataSchema
    >;

    const sectionType = this.getSectionType('aboutMe');

    // Get current AboutMe data
    const currentData =
      (await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'ABOUT_ME',
      )) || {};

    // Update metadata (merge with existing)
    const newData = {
      ...currentData,
      metadata: {
        ...(currentData.metadata || {}),
        ...metadata,
      },
    };

    // Create draft version
    const draftVersion = await this.profileVersionService.createDraftVersion({
      userId: this.auth0UserId,
      sectionType,
      data: newData,
      createdBy: CreatorType.AGENT,
      canonicalId: `about_me-${this.auth0UserId}`,
    });

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'aboutMe',
      updated: [
        {
          ...draftVersion.data,
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        },
      ],
    });

    const fieldCount = Object.keys(metadata).length;
    const fieldsSummary = Object.keys(metadata).join(', ');

    const summary = `Updated ${fieldCount} metadata field(s) (${fieldsSummary}) in About Me section as draft`;

    return { summary, uiAction };
  }
}
