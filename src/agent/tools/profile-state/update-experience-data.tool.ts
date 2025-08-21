import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto, UiActionType } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  updatedItems: z
    .array(updateExperienceSchema)
    .describe(
      'An array of existing work experience objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateExperienceDataTool',
      description: `Updates one or more existing work experience entries in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_STATE', {
          experience: {
            newItems: [], // No new items in this tool
            updatedItems,
          },
        });

        const summary = `Successfully processed ${updatedItems.length} updated experience entries.`;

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
