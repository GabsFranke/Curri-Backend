import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { itemMetadataToolField } from '../../../../profile-data/schemas/item-metadata.schema';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/client';

const bulkAddAboutMeMetadataSchema = z.object({
  metadata: itemMetadataToolField.describe(
    'Metadata as object with key-value pairs to add to About Me. ' +
      'Keys are field names (e.g., "languages", "experience_level"), values can be any JSON type. ' +
      '"technologies" and "skills" are string arrays. "evidence" has one entry per highlight: ' +
      '[{ "highlight": <0-based highlight index>, "skills": ["..."], "metric": "<number it proves, optional>" }]. ' +
      'Short facts about the person are plain keys too, e.g. { "Work authorization": "EU citizen", "Notice period": "30 days" }.',
  ),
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
    const currentDataRaw =
      (await this.profileVersionService.getSingleItemSection(
        this.auth0UserId,
        'ABOUT_ME',
      )) || {};
    const currentData =
      typeof currentDataRaw === 'object' && currentDataRaw !== null
        ? (currentDataRaw as Record<string, unknown>)
        : {};

    // Merge new metadata into existing metadata, details rows as plain keys
    const newData = {
      ...currentData,
      metadata: this.mergeAboutMeMetadata(
        (currentData.metadata as Record<string, unknown>) || {},
        metadata,
      ),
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

    const fieldCount = Object.keys(metadata).length;
    const fieldsSummary = Object.entries(metadata)
      .map(([key, value]) => `${key}: ${String(value)}`)
      .join(', ');

    const summary = `Added ${fieldCount} metadata field(s) (${fieldsSummary}) to About Me section as draft`;

    return { summary, uiAction };
  }
}
