import { AddNewProjectsDataTool } from '../add-new-projects-data.tool';
import { UpdateProjectsDataTool } from '../update-projects-data.tool';

/**
 * Projects toolkit containing all tools for managing projects data
 */
export const projectsToolkit = [AddNewProjectsDataTool, UpdateProjectsDataTool];

/**
 * Create projects toolkit instances
 */
export function createProjectsToolkit() {
  return [new AddNewProjectsDataTool(), new UpdateProjectsDataTool()];
}
