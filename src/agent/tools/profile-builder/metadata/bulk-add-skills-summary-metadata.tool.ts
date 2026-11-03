import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { itemMetadataToolField } from '../../../../profile-data/schemas/item-metadata.schema';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/client';

const bulkAddSkillsSummaryMetadataSchema = z.object({
  metadata: itemMetadataToolField.describe(
    'Metadata as object with key-value pairs to add to Skills Summary. ' +
      'Keys are field names (e.g., "technologies", "certifications"), values can be any JSON type. ' +
      '"technologies" and "skills" are string arrays. "evidence" has one entry per highlight: ' +
      '[{ "highlight": <0-based highlight index>, "skills": ["..."], "metric": "<number it proves, optional>" }].',
  ),
});

export class BulkAddSkillsSummaryMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_add_skills_summary_metadata_tool',
      description:
        'Add metadata fields to the Skills Summary section. Metadata is a JSON object that can store additional structured information.',
      schema: bulkAddSkillsSummaryMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { metadata } = args as z.infer<
      typeof bulkAddSkillsSummaryMetadataSchema
    >;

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

    // Merge new metadata into existing metadata
    const newData = {
      ...currentData,
      metadata: {
        ...((currentData.metadata as Record<string, unknown>) || {}),
        ...metadata,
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

    const fieldCount = Object.keys(metadata).length;
    const fieldsSummary = Object.entries(metadata)
      .map(([key, value]) => `${key}: ${String(value)}`)
      .join(', ');

    const summary = `Added ${fieldCount} metadata field(s) (${fieldsSummary}) to Skills Summary section as draft`;

    return { summary, uiAction };
  }
}
