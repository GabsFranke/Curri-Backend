import { z } from 'zod';
import { aboutMeSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

export class UpdateAboutMeDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'update_about_me_data_tool',
      description: `Upserts the user's core profile information (About Me section).`,
      schema: aboutMeSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const data = args as z.infer<typeof aboutMeSchema>;

    // Create draft version for single-item section
    const draftVersion =
      await this.profileVersionService.updateSingleItemSection({
        userId: this.auth0UserId,
        sectionType: 'ABOUT_ME',
        data,
        createdBy: CreatorType.AGENT,
      });

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'aboutMe',
      updated: [
        {
          ...draftVersion.data,
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        },
      ],
    });

    const summary = `Successfully created draft for About Me section.`;

    return {
      summary,
      uiAction,
    };
  }
}
