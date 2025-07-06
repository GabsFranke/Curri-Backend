import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { educationSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  education: z
    .array(educationSchema)
    .describe(
      'An array of education objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitEducationDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitEducationDataTool',
      description: `Submits one or more new or updated education entries extracted from the user's resume. Use this tool to add or modify education history. Each entry must be a complete object.`,
      schema,
      func: ({ education }: z.infer<typeof schema>): Promise<string> => {
        const newItems = education.filter((item) => !item.id);
        const updatedItems = education.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            education: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${education.length} education entries.`;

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
