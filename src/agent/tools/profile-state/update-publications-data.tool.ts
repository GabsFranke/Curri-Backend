import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updatePublicationSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto, UiActionType } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  updatedItems: z
    .array(updatePublicationSchema)
    .describe(
      'An array of existing publication objects to update. Each item MUST have an ID.',
    ),
});

export class UpdatePublicationsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdatePublicationsDataTool',
      description: `Updates one or more existing publications in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_STATE', {
          publications: {
            newItems: [], // No new items in this tool
            updatedItems,
          },
        });

        const summary = `Successfully processed ${updatedItems.length} updated publication entries.`;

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
