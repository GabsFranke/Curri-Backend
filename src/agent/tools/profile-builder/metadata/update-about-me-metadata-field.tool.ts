import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateAboutMeMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from '../../../dto/ui-action.factory';

export class UpdateAboutMeMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_about_me_metadata_field_tool',
      description:
        'Update an existing metadata field in the AboutMe section. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: updateAboutMeMetadataFieldSchema,
      func: ({
        field,
        value,
        user_facing_msg,
      }: z.infer<typeof updateAboutMeMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          aboutMe: {
            operation: 'UPDATE_METADATA_FIELD',
            field,
            value,
          },
        };

        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', payload);

        const summary = `Successfully updated metadata field "${field}" in AboutMe section to: ${JSON.stringify(value)}`;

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
