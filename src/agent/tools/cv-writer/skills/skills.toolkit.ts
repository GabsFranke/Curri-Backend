import { AddSkillCategoryTool } from './add-category.tool';
import { UpdateSkillCategoryTool } from './update-category.tool';
import { DeleteSkillCategoryTool } from './delete-category.tool';
import { UpdateSkillsSummaryTool } from './update-skills-summary.tool';
import { CvService } from 'src/cv/cv.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';

/**
 * Creates a toolkit for managing the "Skills" section of a CV.
 * This toolkit includes tools for managing skill categories and the overall skills summary.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @param cvOperationQueue - The queue service for serializing CV operations.
 * @returns An array of tools for the skills section.
 */
export const createSkillsToolkit = (
  cvService: CvService,
  authUserId: string,
  cvOperationQueue: CvOperationQueueService,
  thumbnailDebounceService: ThumbnailDebounceService,
) => {
  return [
    new AddSkillCategoryTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    new UpdateSkillCategoryTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    new DeleteSkillCategoryTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
    new UpdateSkillsSummaryTool(
      cvService,
      authUserId,
      cvOperationQueue,
      thumbnailDebounceService,
    ),
  ];
};
