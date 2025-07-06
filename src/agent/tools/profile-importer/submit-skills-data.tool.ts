import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { skillSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  skills: z
    .array(skillSchema)
    .describe(
      'An array of skill objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitSkillsDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitSkillsDataTool',
      description: `Submits one or more new or updated skill entries extracted from the user's resume. Use this tool to add or modify skills. Each entry must be a complete object.`,
      schema,
      func: ({ skills }: z.infer<typeof schema>): Promise<string> => {
        const newItems = skills.filter((item) => !item.id);
        const updatedItems = skills.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            skills: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${skills.length} skill entries.`;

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
