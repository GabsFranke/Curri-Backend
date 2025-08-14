import { StructuredTool } from '@langchain/core/tools';
import {
  AddSectionHighlightTool,
  RemoveSectionHighlightTool,
  UpdateSectionHighlightTool,
  AddSectionMetadataFieldTool,
  UpdateSectionMetadataFieldTool,
  RemoveSectionMetadataFieldTool,
} from '../metadata';

/**
 * Creates a toolkit with all multi-item metadata and highlights tools
 * These tools work with any multi-item section (experience, education, projects, etc.)
 * and require an itemId parameter to identify the specific item
 */
export function createMultiItemMetadataToolkit(): StructuredTool[] {
  return [
    new AddSectionHighlightTool(),
    new RemoveSectionHighlightTool(),
    new UpdateSectionHighlightTool(),
    new AddSectionMetadataFieldTool(),
    new UpdateSectionMetadataFieldTool(),
    new RemoveSectionMetadataFieldTool(),
  ];
}

/**
 * Creates a toolkit with only highlights tools for multi-item sections
 */
export function createMultiItemHighlightsToolkit(): StructuredTool[] {
  return [
    new AddSectionHighlightTool(),
    new RemoveSectionHighlightTool(),
    new UpdateSectionHighlightTool(),
  ];
}

/**
 * Creates a toolkit with only metadata tools for multi-item sections
 */
export function createMultiItemMetadataOnlyToolkit(): StructuredTool[] {
  return [
    new AddSectionMetadataFieldTool(),
    new UpdateSectionMetadataFieldTool(),
    new RemoveSectionMetadataFieldTool(),
  ];
}
