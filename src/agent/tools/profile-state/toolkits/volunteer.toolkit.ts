import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewVolunteerExperienceDataTool } from '../add-new-volunteer-experience-data.tool';
import { UpdateVolunteerExperienceDataTool } from '../update-volunteer-experience-data.tool';

/**
 * Volunteer experience toolkit containing all tools for managing volunteer experience data
 */
export const volunteerToolkit = [
  AddNewVolunteerExperienceDataTool,
  UpdateVolunteerExperienceDataTool,
];

/**
 * Create volunteer experience toolkit instances
 */
export function createVolunteerToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewVolunteerExperienceDataTool(profileVersionService, auth0UserId),
    new UpdateVolunteerExperienceDataTool(profileVersionService, auth0UserId),
  ];
}
