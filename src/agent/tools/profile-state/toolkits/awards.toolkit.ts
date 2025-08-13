import { AddNewAwardsDataTool } from '../add-new-awards-data.tool';
import { UpdateAwardsDataTool } from '../update-awards-data.tool';

/**
 * Awards toolkit containing all tools for managing awards data
 */
export const awardsToolkit = [AddNewAwardsDataTool, UpdateAwardsDataTool];

/**
 * Create awards toolkit instances
 */
export function createAwardsToolkit() {
  return [new AddNewAwardsDataTool(), new UpdateAwardsDataTool()];
}
