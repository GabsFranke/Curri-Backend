import { DeleteCvSectionTool } from './delete-cv-section.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for miscellaneous CV operations.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array containing the miscellaneous tools.
 */
export const createMiscToolkit = (cvService: CvService, authUserId: string) => {
  return [new DeleteCvSectionTool(cvService, authUserId)];
};
