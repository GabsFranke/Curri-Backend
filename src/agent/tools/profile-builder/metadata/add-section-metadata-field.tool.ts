import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addSectionMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';

export class AddSectionMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddSectionMetadataFieldTool',
      description:
        'Add or set a metadata field in a specific item from any multi-item profile section (experience, education, projects, certifications, awards, publications, volunteer)',
      schema: addSectionMetadataFieldSchema,
      func: ({
        sectionType,
        itemId,
        field,
        value,
      }: z.infer<typeof addSectionMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          [sectionType]: {
            operation: 'ADD_METADATA_FIELD',
            itemId,
            field,
            value,
          },
        };

        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload,
        };

        const summary = `Successfully added metadata field "${field}" to ${sectionType} item ${itemId} with value: ${JSON.stringify(value)}`;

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
