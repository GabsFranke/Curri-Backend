import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewExperienceDataTool } from '../add-new-experience-data.tool';
import { UpdateExperienceDataTool } from '../update-experience-data.tool';

/**
 * Experience toolkit containing all tools for managing experience data
 */
export const experienceToolkit = [
  AddNewExperienceDataTool,
  UpdateExperienceDataTool,
];

/**
 * Create experience toolkit instances
 */
export function createExperienceToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewExperienceDataTool(profileVersionService, auth0UserId),
    new UpdateExperienceDataTool(profileVersionService, auth0UserId),
  ];
}
