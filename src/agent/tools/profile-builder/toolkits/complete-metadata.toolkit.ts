import { StructuredTool } from '@langchain/core/tools';
import { createSingleRecordMetadataToolkit } from './single-record-metadata.toolkit';
import { createMultiItemMetadataToolkit } from './multi-item-metadata.toolkit';

/**
 * Creates a comprehensive toolkit with all metadata and highlights tools
 * Includes both single-record (AboutMe, SkillsSummary) and multi-item section tools
 */
export function createCompleteMetadataToolkit(): StructuredTool[] {
  return [
    ...createSingleRecordMetadataToolkit(),
    ...createMultiItemMetadataToolkit(),
  ];
}

/**
 * Creates a toolkit with only highlights tools (both single-record and multi-item)
 */
export function createAllHighlightsToolkit(): StructuredTool[] {
  const singleRecordTools = createSingleRecordMetadataToolkit();
  const multiItemTools = createMultiItemMetadataToolkit();

  // Filter to only highlights tools
  const highlightsTools = [
    ...singleRecordTools.filter((tool) => tool.name.includes('Highlight')),
    ...multiItemTools.filter((tool) => tool.name.includes('Highlight')),
  ];

  return highlightsTools;
}

/**
 * Creates a toolkit with only metadata field tools (both single-record and multi-item)
 */
export function createAllMetadataFieldsToolkit(): StructuredTool[] {
  const singleRecordTools = createSingleRecordMetadataToolkit();
  const multiItemTools = createMultiItemMetadataToolkit();

  // Filter to only metadata field tools
  const metadataTools = [
    ...singleRecordTools.filter((tool) => tool.name.includes('MetadataField')),
    ...multiItemTools.filter((tool) => tool.name.includes('MetadataField')),
  ];

  return metadataTools;
}
