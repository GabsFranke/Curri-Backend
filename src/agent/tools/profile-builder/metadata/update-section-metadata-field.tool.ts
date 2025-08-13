import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSectionMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';

export class UpdateSectionMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateSectionMetadataFieldTool',
      description:
        'Update an existing metadata field in a specific item from any multi-item profile section',
      schema: updateSectionMetadataFieldSchema,
      func: ({
        sectionType,
        itemId,
        field,
        value,
      }: z.infer<typeof updateSectionMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          [sectionType]: {
            operation: 'UPDATE_METADATA_FIELD',
            itemId,
            field,
            value,
          },
        };

        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload,
        };

        const summary = `Successfully updated metadata field "${field}" in ${sectionType} item ${itemId} to: ${JSON.stringify(value)}`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
          }),
        );
      },
    });
  }
}
