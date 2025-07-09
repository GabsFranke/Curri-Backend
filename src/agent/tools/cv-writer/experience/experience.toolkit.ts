import { AddExperienceItemTool } from './add-item.tool';
import { UpdateExperienceItemTool } from './update-item.tool';
import { DeleteExperienceItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for managing the "Experience" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting experience items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the experience section.
 */
export const createExperienceToolkit = (
  cvService: CvService,
  authUserId: string,
) => {
  return [
    new AddExperienceItemTool(cvService, authUserId),
    new UpdateExperienceItemTool(cvService, authUserId),
    new DeleteExperienceItemTool(cvService, authUserId),
  ];
};
