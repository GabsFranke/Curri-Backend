import { z } from 'zod';
import { aboutMeSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

export class UpdateAboutMeDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'update_about_me_data_tool',
      description: `Upserts the user's core profile information (About Me section).`,
      schema: aboutMeSchema,
    });
  }

  protected executeOperation(args: Record<string, unknown>): {
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
    profileDataUpdate: Record<string, unknown>;
  } {
    const data = args as z.infer<typeof aboutMeSchema>;

    const uiAction = createUiAction('UPDATE_STATE', {
      aboutMe: data,
    });

    const summary = `Successfully processed "About Me" data.`;

    // Return profile data update for artifact storage
    return {
      summary,
      uiAction,
      profileDataUpdate: {
        aboutMe: data,
      },
    };
  }
}
