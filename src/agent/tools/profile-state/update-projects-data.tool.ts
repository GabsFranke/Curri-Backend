import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateProjectSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  updatedItems: z
    .array(updateProjectSchema)
    .describe(
      'An array of existing project objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateProjectsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateProjectsDataTool',
      description: `Updates one or more existing projects in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            projects: {
              newItems: [], // No new items in this tool
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${updatedItems.length} updated project entries.`;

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
