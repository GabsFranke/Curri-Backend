import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSectionMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveSectionMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_section_metadata_field_tool',
      description:
        'Remove a metadata field from a specific item in any multi-item profile section. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: removeSectionMetadataFieldSchema,
      func: ({
        sectionType,
        itemId,
        field,
        user_facing_msg,
      }: z.infer<typeof removeSectionMetadataFieldSchema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          [sectionType]: {
            operation: 'REMOVE_METADATA_FIELD',
            itemId,
            field,
          },
        });

        const summary = `Successfully removed metadata field "${field}" from ${sectionType} item ${itemId}`;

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
