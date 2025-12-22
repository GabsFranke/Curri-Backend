import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewAwardsDataTool } from '../add-new-awards-data.tool';
import { UpdateAwardsDataTool } from '../update-awards-data.tool';

/**
 * Awards toolkit containing all tools for managing awards data
 */
export const awardsToolkit = [AddNewAwardsDataTool, UpdateAwardsDataTool];

/**
 * Create awards toolkit instances
 */
export function createAwardsToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewAwardsDataTool(profileVersionService, auth0UserId),
    new UpdateAwardsDataTool(profileVersionService, auth0UserId),
  ];
}
