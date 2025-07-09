import { AddLanguageItemTool } from './add-item.tool';
import { UpdateLanguageItemTool } from './update-item.tool';
import { DeleteLanguageItemTool } from './delete-item.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for managing the "Languages" section of a CV.
 * This toolkit includes tools for adding, updating, and deleting language items.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the languages section.
 */
export const createLanguagesToolkit = (
  cvService: CvService,
  authUserId: string,
) => {
  return [
    new AddLanguageItemTool(cvService, authUserId),
    new UpdateLanguageItemTool(cvService, authUserId),
    new DeleteLanguageItemTool(cvService, authUserId),
  ];
};
