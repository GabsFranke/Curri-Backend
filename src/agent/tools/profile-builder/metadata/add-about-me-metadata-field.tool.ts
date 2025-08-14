import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addAboutMeMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';

export class AddAboutMeMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddAboutMeMetadataFieldTool',
      description: 'Add or set a metadata field in the AboutMe section',
      schema: addAboutMeMetadataFieldSchema,
      func: ({
        field,
        value,
      }: z.infer<typeof addAboutMeMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          aboutMe: {
            operation: 'ADD_METADATA_FIELD',
            field,
            value,
          },
        };

        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload,
        };

        const summary = `Successfully added metadata field "${field}" to AboutMe section with value: ${JSON.stringify(value)}`;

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
