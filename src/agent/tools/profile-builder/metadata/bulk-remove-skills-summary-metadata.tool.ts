import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';

const bulkRemoveSkillsSummaryMetadataSchema = z.object({
  metadataKeys: z
    .array(z.string())
    .describe('Array of metadata field keys to remove from Skills Summary'),
});

export class BulkRemoveSkillsSummaryMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_remove_skills_summary_metadata_tool',
      description:
        'Remove metadata fields from the Skills Summary section. Metadata is a JSON object that can store additional structured information.',
      schema: bulkRemoveSkillsSummaryMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { metadataKeys } = args as z.infer<
      typeof bulkRemoveSkillsSummaryMetadataSchema
    >;

    const sectionType = this.getSectionType('skillsSummary');

    // Get current SkillsSummary data
    const currentData =
      ((await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'SKILLS_SUMMARY',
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
      canonicalId: `skills_summary-${this.auth0UserId}`,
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

    const summary = `Removed ${metadataKeys.length} metadata field(s) (${metadataKeys.join(', ')}) from Skills Summary section as draft`;

    return { summary, uiAction };
  }
}
