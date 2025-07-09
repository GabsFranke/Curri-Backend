import { UpdateSummaryTool } from './update-summary.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for managing the "Summary" section of a CV.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array containing the "Summary" tool.
 */
export const createSummaryToolkit = (
  cvService: CvService,
  authUserId: string,
) => {
  return [new UpdateSummaryTool(cvService, authUserId)];
};
