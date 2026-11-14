import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewSkillsDataTool } from '../add-new-skills-data.tool';
import { UpdateSkillsDataTool } from '../update-skills-data.tool';

/**
 * Create skills toolkit instances
 */
export function createSkillsToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewSkillsDataTool(profileVersionService, auth0UserId),
    new UpdateSkillsDataTool(profileVersionService, auth0UserId),
  ];
}
