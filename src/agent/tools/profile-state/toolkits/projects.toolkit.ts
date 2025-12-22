import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { AddNewProjectsDataTool } from '../add-new-projects-data.tool';
import { UpdateProjectsDataTool } from '../update-projects-data.tool';

/**
 * Projects toolkit containing all tools for managing projects data
 */
export const projectsToolkit = [AddNewProjectsDataTool, UpdateProjectsDataTool];

/**
 * Create projects toolkit instances
 */
export function createProjectsToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
) {
  return [
    new AddNewProjectsDataTool(profileVersionService, auth0UserId),
    new UpdateProjectsDataTool(profileVersionService, auth0UserId),
  ];
}
