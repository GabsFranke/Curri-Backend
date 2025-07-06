import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { experienceSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  experience: z
    .array(experienceSchema)
    .describe(
      'An array of work experience objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitExperienceDataTool',
      description: `Submits one or more new or updated work experience entries extracted from the user's resume. Use this tool to add or modify work history. Each entry must be a complete object.`,
      schema,
      func: ({ experience }: z.infer<typeof schema>): Promise<string> => {
        const newItems = experience.filter((item) => !item.id);
        const updatedItems = experience.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            experience: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${experience.length} experience entries.`;

        // Return a stringified JSON object so the streaming service can parse it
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
