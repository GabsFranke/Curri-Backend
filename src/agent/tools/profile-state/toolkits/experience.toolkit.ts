import { AddNewExperienceDataTool } from '../add-new-experience-data.tool';
import { UpdateExperienceDataTool } from '../update-experience-data.tool';

/**
 * Experience toolkit containing all tools for managing experience data
 */
export const experienceToolkit = [
  AddNewExperienceDataTool,
  UpdateExperienceDataTool,
];

/**
 * Create experience toolkit instances
 */
export function createExperienceToolkit() {
  return [new AddNewExperienceDataTool(), new UpdateExperienceDataTool()];
}
