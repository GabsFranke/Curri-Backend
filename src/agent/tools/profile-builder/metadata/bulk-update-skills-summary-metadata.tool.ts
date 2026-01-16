import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';

const bulkUpdateSkillsSummaryMetadataSchema = z.object({
  metadata: z
    .array(
      z.object({
        key: z.string().describe('Metadata key'),
        value: z
          .unknown()
          .describe(
            'Metadata value - can be any JSON value: string, number, boolean, array, or object',
          ),
      }),
    )
    .describe(
      'Metadata as array of key-value pairs to update in Skills Summary',
    ),
});

export class BulkUpdateSkillsSummaryMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_update_skills_summary_metadata_tool',
      description:
        'Update metadata fields in the Skills Summary section. Metadata is a JSON object that can store additional structured information.',
      schema: bulkUpdateSkillsSummaryMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { metadata } = args as z.infer<
      typeof bulkUpdateSkillsSummaryMetadataSchema
    >;

    // Convert array format to record format
    // Values can be any JSON type
    const metadataRecord: Record<string, unknown> = {};
    metadata.forEach((item) => {
      metadataRecord[item.key] = item.value;
    });

    const sectionType = this.getSectionType('skillsSummary');

    // Get current SkillsSummary data
    const currentDataRaw =
      (await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'SKILLS_SUMMARY',
      )) || {};
    const currentData =
      typeof currentDataRaw === 'object' && currentDataRaw !== null
        ? (currentDataRaw as Record<string, unknown>)
        : {};

    // Normalize existing metadata to handle legacy array-like structure
    const existingMetadata =
      (currentData.metadata as Record<string, unknown>) || {};
    const normalizedMetadata = this.normalizeMetadata(existingMetadata);

    // Update metadata (merge with existing)
    const newData = {
      ...currentData,
      metadata: {
        ...normalizedMetadata,
        ...metadataRecord,
      },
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

    const fieldCount = metadata.length;
    const fieldsSummary = metadata
      .map((m) => `${m.key}: ${String(m.value)}`)
      .join(', ');

    const summary = `Updated ${fieldCount} metadata field(s) (${fieldsSummary}) in Skills Summary section as draft`;

    return { summary, uiAction };
  }
}
