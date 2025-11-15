import { StructuredTool } from '@langchain/core/tools';
import {
  BulkAddAboutMeMetadataTool,
  BulkUpdateAboutMeMetadataTool,
  BulkRemoveAboutMeMetadataTool,
  BulkAddSkillsSummaryMetadataTool,
  BulkUpdateSkillsSummaryMetadataTool,
  BulkRemoveSkillsSummaryMetadataTool,
  BulkAddSectionMetadataTool,
  BulkUpdateSectionMetadataTool,
  BulkRemoveSectionMetadataTool,
} from '../metadata';

/**
 * Creates a toolkit with all bulk metadata and highlights tools
 * These tools allow adding/updating/removing multiple fields and highlights in a single operation
 * Much more efficient than single-field operations
 */
export function createBulkMetadataToolkit(): StructuredTool[] {
  return [
    // AboutMe bulk operations
    new BulkAddAboutMeMetadataTool(),
    new BulkUpdateAboutMeMetadataTool(),
    new BulkRemoveAboutMeMetadataTool(),

    // SkillsSummary bulk operations
    new BulkAddSkillsSummaryMetadataTool(),
    new BulkUpdateSkillsSummaryMetadataTool(),
    new BulkRemoveSkillsSummaryMetadataTool(),

    // Multi-item sections bulk operations
    new BulkAddSectionMetadataTool(),
    new BulkUpdateSectionMetadataTool(),
    new BulkRemoveSectionMetadataTool(),
  ];
}

/**
 * Creates a toolkit with only bulk add operations
 * Useful for import/creation workflows where you're primarily adding data
 */
export function createBulkAddToolkit(): StructuredTool[] {
  return [
    new BulkAddAboutMeMetadataTool(),
    new BulkAddSkillsSummaryMetadataTool(),
    new BulkAddSectionMetadataTool(),
  ];
}

/**
 * Creates a toolkit with only bulk update operations
 * Useful for optimization workflows where you're refining existing data
 */
export function createBulkUpdateToolkit(): StructuredTool[] {
  return [
    new BulkUpdateAboutMeMetadataTool(),
    new BulkUpdateSkillsSummaryMetadataTool(),
    new BulkUpdateSectionMetadataTool(),
  ];
}

/**
 * Creates a toolkit with only bulk remove operations
 * Useful for cleanup workflows
 */
export function createBulkRemoveToolkit(): StructuredTool[] {
  return [
    new BulkRemoveAboutMeMetadataTool(),
    new BulkRemoveSkillsSummaryMetadataTool(),
    new BulkRemoveSectionMetadataTool(),
  ];
}
