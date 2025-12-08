import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';

const bulkRemoveAboutMeMetadataSchema = z.object({
  metadataKeys: z
    .array(z.string())
    .describe('Array of metadata field keys to remove from About Me'),
});

export class BulkRemoveAboutMeMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_remove_about_me_metadata_tool',
      description:
        'Remove metadata fields from the About Me section. Metadata is a JSON object that can store additional structured information.',
      schema: bulkRemoveAboutMeMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { metadataKeys } = args as z.infer<
      typeof bulkRemoveAboutMeMetadataSchema
    >;

    const sectionType = this.getSectionType('aboutMe');

    // Get current AboutMe data
    const currentData =
      ((await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'ABOUT_ME',
      )) as Record<string, unknown>) || {};

    // Remove metadata keys
    const newMetadata = {
      ...((currentData.metadata as Record<string, unknown>) || {}),
    };
    for (const key of metadataKeys) {
      delete newMetadata[key];
    }

    const newData = {
      ...currentData,
      metadata: newMetadata,
    };

    // Create draft version
    const draftVersion = await this.profileVersionService.createDraftVersion({
      userId: this.auth0UserId,
      sectionType,
      data: newData as JsonValue,
      createdBy: CreatorType.AGENT,
      canonicalId: `about_me-${this.auth0UserId}`,
    });

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'aboutMe',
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

    const summary = `Removed ${metadataKeys.length} metadata field(s) (${metadataKeys.join(', ')}) from About Me section as draft`;

    return { summary, uiAction };
  }
}
