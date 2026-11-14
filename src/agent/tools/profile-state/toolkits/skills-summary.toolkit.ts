import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { UpdateSkillsSummaryDataTool } from '../update-skills-summary-data.tool';

/**
 * Create skills summary toolkit instances
 */
export function createSkillsSummaryToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [new UpdateSkillsSummaryDataTool(profileVersionService, auth0UserId)];
}
