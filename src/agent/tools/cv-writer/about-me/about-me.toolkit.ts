import { UpdateAboutMeTool } from './update-about-me.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

/**
 * Creates a toolkit for managing the "About Me" section of a CV.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array containing the "About Me" tool.
 */
export const createAboutMeToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
) => {
  return [new UpdateAboutMeTool(cvService, authUserId, cvOperationQueue)];
};
