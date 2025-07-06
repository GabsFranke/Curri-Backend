import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { projectSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  projects: z
    .array(projectSchema)
    .describe(
      'An array of project objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitProjectsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitProjectsDataTool',
      description: `Submits one or more new or updated project entries extracted from the user's resume. Use this tool to add or modify projects. Each entry must be a complete object.`,
      schema,
      func: ({ projects }: z.infer<typeof schema>): Promise<string> => {
        const newItems = projects.filter((item) => !item.id);
        const updatedItems = projects.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            projects: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${projects.length} project entries.`;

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
