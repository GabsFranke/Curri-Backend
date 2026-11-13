import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewAwardsDataTool } from '../add-new-awards-data.tool';
import { UpdateAwardsDataTool } from '../update-awards-data.tool';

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
