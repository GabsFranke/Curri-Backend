import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { UpdateAboutMeDataTool } from '../update-about-me-data.tool';

/**
 * About Me toolkit containing all tools for managing about me data
 */
export const aboutMeToolkit = [UpdateAboutMeDataTool];

/**
 * Create about me toolkit instances
 */
export function createAboutMeToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [new UpdateAboutMeDataTool(profileVersionService, auth0UserId)];
}
