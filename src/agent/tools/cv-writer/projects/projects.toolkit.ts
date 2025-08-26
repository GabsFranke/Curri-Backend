import { AddProjectItemTool } from './add-item.tool';
import { UpdateProjectItemTool } from './update-item.tool';
import { DeleteProjectItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

/**
 * Creates a toolkit for managing the "Projects" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting project items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the projects section.
 */
export const createProjectsToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return [
    new AddProjectItemTool(cvService, authUserId, cvOperationQueue),
    new UpdateProjectItemTool(cvService, authUserId, cvOperationQueue),
    new DeleteProjectItemTool(cvService, authUserId, cvOperationQueue),
  ];
};
