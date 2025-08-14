import { AddNewCertificationsDataTool } from '../add-new-certifications-data.tool';
import { UpdateCertificationsDataTool } from '../update-certifications-data.tool';

/**
 * Certifications toolkit containing all tools for managing certifications data
 */
export const certificationsToolkit = [
  AddNewCertificationsDataTool,
  UpdateCertificationsDataTool,
];

/**
 * Create certifications toolkit instances
 */
export function createCertificationsToolkit() {
  return [
    new AddNewCertificationsDataTool(),
    new UpdateCertificationsDataTool(),
  ];
}
