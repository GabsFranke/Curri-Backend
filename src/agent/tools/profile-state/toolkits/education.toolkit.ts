import { AddNewEducationDataTool } from '../add-new-education-data.tool';
import { UpdateEducationDataTool } from '../update-education-data.tool';

/**
 * Education toolkit containing all tools for managing education data
 */
export const educationToolkit = [
  AddNewEducationDataTool,
  UpdateEducationDataTool,
];

/**
 * Create education toolkit instances
 */
export function createEducationToolkit() {
  return [new AddNewEducationDataTool(), new UpdateEducationDataTool()];
}
