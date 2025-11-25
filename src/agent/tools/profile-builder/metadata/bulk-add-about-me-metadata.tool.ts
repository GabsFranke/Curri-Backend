import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const bulkAddAboutMeMetadataSchema = z.object({
  metadata: z
    .record(z.unknown())
    .describe('Metadata object with key-value pairs to add to About Me'),
});

export class BulkAddAboutMeMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_add_about_me_metadata_tool',
      description:
        'Add metadata fields to the About Me section. Metadata is a JSON object that can store additional structured information.',
      schema: bulkAddAboutMeMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { metadata } = args as z.infer<typeof bulkAddAboutMeMetadataSchema>;

    const sectionType = this.getSectionType('aboutMe');

    // Get current AboutMe data
    const currentData =
      (await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'ABOUT_ME',
      )) || {};

    // Merge new metadata into existing metadata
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

    const summary = `Added ${fieldCount} metadata field(s) (${fieldsSummary}) to About Me section as draft`;

    return { summary, uiAction };
  }
}
