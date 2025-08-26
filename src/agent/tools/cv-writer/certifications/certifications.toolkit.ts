import { AddCertificationItemTool } from './add-item.tool';
import { UpdateCertificationItemTool } from './update-item.tool';
import { DeleteCertificationItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

/**
 * Creates a toolkit for managing the "Certifications" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting certification items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the certifications section.
 */
export const createCertificationsToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return [
    new AddCertificationItemTool(cvService, authUserId, cvOperationQueue),
    new UpdateCertificationItemTool(cvService, authUserId, cvOperationQueue),
    new DeleteCertificationItemTool(cvService, authUserId, cvOperationQueue),
  ];
};
