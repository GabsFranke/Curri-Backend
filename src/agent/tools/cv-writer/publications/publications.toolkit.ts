import { AddPublicationItemTool } from './add-item.tool';
import { UpdatePublicationItemTool } from './update-item.tool';
import { DeletePublicationItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

/**
 * Creates a toolkit for managing the "Publications" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting publication items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the publications section.
 */
export const createPublicationsToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return [
    new AddPublicationItemTool(cvService, authUserId, cvOperationQueue),
    new UpdatePublicationItemTool(cvService, authUserId, cvOperationQueue),
    new DeletePublicationItemTool(cvService, authUserId, cvOperationQueue),
  ];
};
