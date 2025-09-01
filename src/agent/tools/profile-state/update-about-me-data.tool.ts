import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { aboutMeSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class UpdateAboutMeDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'update_about_me_data_tool',
      description: `Upserts the user's core profile information (About Me section).`,
      schema: aboutMeSchema,
      func: (data: z.infer<typeof aboutMeSchema>): Promise<string> => {
        const uiAction: UiActionDto = createUiAction('UPDATE_STATE', {
          aboutMe: data,
        });

        const summary = `Successfully processed "About Me" data.`;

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
