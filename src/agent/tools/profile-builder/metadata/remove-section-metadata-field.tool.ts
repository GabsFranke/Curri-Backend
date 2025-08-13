import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSectionMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class RemoveSectionMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'RemoveSectionMetadataFieldTool',
      description:
        'Remove a metadata field from a specific item in any multi-item profile section',
      schema: removeSectionMetadataFieldSchema,
      func: ({
        sectionType,
        itemId,
        field,
      }: z.infer<typeof removeSectionMetadataFieldSchema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            [sectionType]: {
              operation: 'REMOVE_METADATA_FIELD',
              itemId,
              field,
            },
          },
        };

        const summary = `Successfully removed metadata field "${field}" from ${sectionType} item ${itemId}`;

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
