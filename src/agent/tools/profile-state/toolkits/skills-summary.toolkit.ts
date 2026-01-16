import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { UpdateSkillsSummaryDataTool } from '../update-skills-summary-data.tool';

/**
 * Skills Summary toolkit containing all tools for managing skills summary data
 */
export const skillsSummaryToolkit = [UpdateSkillsSummaryDataTool];

/**
 * Create skills summary toolkit instances
 */
export function createSkillsSummaryToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [new UpdateSkillsSummaryDataTool(profileVersionService, auth0UserId)];
}
