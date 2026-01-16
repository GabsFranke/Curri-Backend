import { AddEducationItemTool } from './add-item.tool';
import { UpdateEducationItemTool } from './update-item.tool';
import { DeleteEducationItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';

/**
 * Creates a toolkit for managing the "Education" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting education items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the education section.
 */
export const createEducationToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
  thumbnailDebounceService: ThumbnailDebounceService,
) => {
  return [
    new AddEducationItemTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    new UpdateEducationItemTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    new DeleteEducationItemTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
  ];
};
