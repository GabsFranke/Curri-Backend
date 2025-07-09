import { AddVolunteerExperienceItemTool } from './add-item.tool';
import { UpdateVolunteerExperienceItemTool } from './update-item.tool';
import { DeleteVolunteerExperienceItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for managing the "Volunteer Experience" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting volunteer experience items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the volunteer experience section.
 */
export const createVolunteerToolkit = (
  cvService: CvService,
  authUserId: string,
) => {
  return [
    new AddVolunteerExperienceItemTool(cvService, authUserId),
    new UpdateVolunteerExperienceItemTool(cvService, authUserId),
    new DeleteVolunteerExperienceItemTool(cvService, authUserId),
  ];
};
