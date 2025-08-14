import { AddNewPublicationsDataTool } from '../add-new-publications-data.tool';
import { UpdatePublicationsDataTool } from '../update-publications-data.tool';

/**
 * Publications toolkit containing all tools for managing publications data
 */
export const publicationsToolkit = [
  AddNewPublicationsDataTool,
  UpdatePublicationsDataTool,
];

/**
 * Create publications toolkit instances
 */
export function createPublicationsToolkit() {
  return [new AddNewPublicationsDataTool(), new UpdatePublicationsDataTool()];
}
