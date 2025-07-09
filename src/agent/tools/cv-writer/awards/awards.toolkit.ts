import { AddAwardItemTool } from './add-item.tool';
import { UpdateAwardItemTool } from './update-item.tool';
import { DeleteAwardItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for managing the "Awards" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting award items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the awards section.
 */
export const createAwardsToolkit = (
  cvService: CvService,
  authUserId: string,
) => {
  return [
    new AddAwardItemTool(cvService, authUserId),
    new UpdateAwardItemTool(cvService, authUserId),
    new DeleteAwardItemTool(cvService, authUserId),
  ];
};
