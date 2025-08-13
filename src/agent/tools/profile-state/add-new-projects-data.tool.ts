import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createProjectSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createProjectSchema)
    .describe('An array of new project objects to add.'),
});

export class AddNewProjectsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewProjectsDataTool',
      description: `Adds one or more new projects to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            projects: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

        const summary = `Successfully processed ${newItems.length} new project entries.`;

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
