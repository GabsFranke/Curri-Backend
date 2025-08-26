import { AddExperienceItemTool } from './add-item.tool';
import { UpdateExperienceItemTool } from './update-item.tool';
import { DeleteExperienceItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

/**
 * Creates a toolkit for managing the "Experience" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting experience items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @param cvOperationQueue - The queue service for serializing CV operations.
 * @returns An array of tools for the experience section.
 */
export const createExperienceToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return [
    new AddExperienceItemTool(cvService, authUserId, cvOperationQueue),
    new UpdateExperienceItemTool(cvService, authUserId, cvOperationQueue),
    new DeleteExperienceItemTool(cvService, authUserId, cvOperationQueue),
  ];
};
