import { AddNewSkillsDataTool } from '../add-new-skills-data.tool';
import { UpdateSkillsDataTool } from '../update-skills-data.tool';

/**
 * Skills toolkit containing all tools for managing skills data
 */
export const skillsToolkit = [AddNewSkillsDataTool, UpdateSkillsDataTool];

/**
 * Create skills toolkit instances
 */
export function createSkillsToolkit() {
  return [new AddNewSkillsDataTool(), new UpdateSkillsDataTool()];
}
