import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { volunteerExperienceSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  volunteerExperience: z
    .array(volunteerExperienceSchema)
    .describe(
      'An array of volunteer experience objects. Can be new entries or existing ones with an ID for updates.',
    ),
});

export class SubmitVolunteerExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'SubmitVolunteerExperienceDataTool',
      description: `Submits one or more new or updated volunteer experience entries extracted from the user's resume. Use this tool to add or modify volunteer experiences. Each entry must be a complete object.`,
      schema,
      func: ({
        volunteerExperience,
      }: z.infer<typeof schema>): Promise<string> => {
        const newItems = volunteerExperience.filter((item) => !item.id);
        const updatedItems = volunteerExperience.filter((item) => !!item.id);

        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            volunteerExperience: {
              newItems,
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${volunteerExperience.length} volunteer experience entries.`;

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
