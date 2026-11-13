import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewPublicationsDataTool } from '../add-new-publications-data.tool';
import { UpdatePublicationsDataTool } from '../update-publications-data.tool';

/**
 * Create publications toolkit instances
 */
export function createPublicationsToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewPublicationsDataTool(profileVersionService, auth0UserId),
    new UpdatePublicationsDataTool(profileVersionService, auth0UserId),
  ];
}
