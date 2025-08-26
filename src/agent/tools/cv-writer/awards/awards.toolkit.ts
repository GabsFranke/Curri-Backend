import { AddAwardItemTool } from './add-item.tool';
import { UpdateAwardItemTool } from './update-item.tool';
import { DeleteAwardItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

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
  cvOperationQueue: CvOperationQueueService,
) => {
  return [
    new AddAwardItemTool(cvService, authUserId, cvOperationQueue),
    new UpdateAwardItemTool(cvService, authUserId, cvOperationQueue),
    new DeleteAwardItemTool(cvService, authUserId, cvOperationQueue),
  ];
};
