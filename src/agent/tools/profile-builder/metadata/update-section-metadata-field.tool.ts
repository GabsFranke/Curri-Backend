import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSectionMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from '../../../dto/ui-action.factory';

export class UpdateSectionMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_section_metadata_field_tool',
      description:
        'Update an existing metadata field in a specific item from any multi-item profile section. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: updateSectionMetadataFieldSchema,
      func: ({
        sectionType,
        itemId,
        field,
        value,
        user_facing_msg,
      }: z.infer<typeof updateSectionMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          [sectionType]: {
            operation: 'UPDATE_METADATA_FIELD',
            itemId,
            field,
            value,
          },
        };

        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', payload);

        const summary = `Successfully updated metadata field "${field}" in ${sectionType} item ${itemId} to: ${JSON.stringify(value)}`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
            user_facing_msg,
          }),
        );
      },
    });
  }
}
