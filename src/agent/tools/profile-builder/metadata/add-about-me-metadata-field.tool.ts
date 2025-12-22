import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addAboutMeMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

export class AddAboutMeMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_about_me_metadata_field_tool',
      description:
        'Add or set a metadata field in the AboutMe section. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: addAboutMeMetadataFieldSchema,
      func: ({
        field,
        value,
        user_facing_msg,
      }: z.infer<typeof addAboutMeMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          aboutMe: {
            operation: 'ADD_METADATA_FIELD',
            field,
            value,
          },
        };

        const uiAction: UiActionDto = createUiAction(
          'UPDATE_PROFILE_ITEM',
          payload,
        );

        const summary = `Successfully added metadata field "${field}" to AboutMe section with value: ${JSON.stringify(value)}`;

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
