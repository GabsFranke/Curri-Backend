import { AddSkillCategoryTool } from './add-category.tool';
import { UpdateSkillCategoryTool } from './update-category.tool';
import { DeleteSkillCategoryTool } from './delete-category.tool';
import { UpdateSkillsSummaryTool } from './update-skills-summary.tool';
import { CvService } from 'src/cv/cv.service';

/**
 * Creates a toolkit for managing the "Skills" section of a CV.
 * This toolkit includes tools for managing skill categories and the overall skills summary.
 * @param cvService - The service for interacting with CV data.
 * @param authUserId - The authenticated user's ID.
 * @returns An array of tools for the skills section.
 */
export const createSkillsToolkit = (
  cvService: CvService,
  authUserId: string,
) => {
  return [
    new AddSkillCategoryTool(cvService, authUserId),
    new UpdateSkillCategoryTool(cvService, authUserId),
    new DeleteSkillCategoryTool(cvService, authUserId),
    new UpdateSkillsSummaryTool(cvService, authUserId),
  ];
};
