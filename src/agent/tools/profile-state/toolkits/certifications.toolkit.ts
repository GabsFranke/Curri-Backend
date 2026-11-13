import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewCertificationsDataTool } from '../add-new-certifications-data.tool';
import { UpdateCertificationsDataTool } from '../update-certifications-data.tool';

/**
 * Create certifications toolkit instances
 */
export function createCertificationsToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewCertificationsDataTool(profileVersionService, auth0UserId),
    new UpdateCertificationsDataTool(profileVersionService, auth0UserId),
  ];
}
