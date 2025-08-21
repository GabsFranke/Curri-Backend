import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateCertificationSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto, UiActionType } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

const schema = z.object({
  updatedItems: z
    .array(updateCertificationSchema)
    .describe(
      'An array of existing certification objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateCertificationsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateCertificationsDataTool',
      description: `Updates one or more existing certifications in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_STATE', {
          certifications: {
            newItems: [], // No new items in this tool
            updatedItems,
          },
        });

        const summary = `Successfully processed ${updatedItems.length} updated certification entries.`;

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
