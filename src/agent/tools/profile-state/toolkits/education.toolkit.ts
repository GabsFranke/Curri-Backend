import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewEducationDataTool } from '../add-new-education-data.tool';
import { UpdateEducationDataTool } from '../update-education-data.tool';

/**
 * Education toolkit containing all tools for managing education data
 */
export const educationToolkit = [
  AddNewEducationDataTool,
  UpdateEducationDataTool,
];

/**
 * Create education toolkit instances
 */
export function createEducationToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewEducationDataTool(profileVersionService, auth0UserId),
    new UpdateEducationDataTool(profileVersionService, auth0UserId),
  ];
}
