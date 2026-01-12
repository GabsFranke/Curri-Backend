import { StructuredTool } from '@langchain/core/tools';
import {
  AddAboutMeHighlightTool,
  RemoveAboutMeHighlightTool,
  UpdateAboutMeHighlightTool,
  AddAboutMeMetadataFieldTool,
  UpdateAboutMeMetadataFieldTool,
  RemoveAboutMeMetadataFieldTool,
  AddSkillsSummaryHighlightTool,
  RemoveSkillsSummaryHighlightTool,
  UpdateSkillsSummaryHighlightTool,
} from '../metadata';

/**
 * Creates a toolkit with all single-record metadata and highlights tools
 * Includes tools for AboutMe and SkillsSummary sections
 */
export function createSingleRecordMetadataToolkit(): StructuredTool[] {
  return [
    // AboutMe Tools
    new AddAboutMeHighlightTool(),
    new RemoveAboutMeHighlightTool(),
    new UpdateAboutMeHighlightTool(),
    new AddAboutMeMetadataFieldTool(),
    new UpdateAboutMeMetadataFieldTool(),
    new RemoveAboutMeMetadataFieldTool(),

    // SkillsSummary Tools (highlights only, no metadata)
    new AddSkillsSummaryHighlightTool(),
    new RemoveSkillsSummaryHighlightTool(),
    new UpdateSkillsSummaryHighlightTool(),
  ];
}

/**
 * Creates a toolkit with only AboutMe metadata and highlights tools
 */
export function createAboutMeMetadataToolkit(): StructuredTool[] {
  return [
    new AddAboutMeHighlightTool(),
    new RemoveAboutMeHighlightTool(),
    new UpdateAboutMeHighlightTool(),
    new AddAboutMeMetadataFieldTool(),
    new UpdateAboutMeMetadataFieldTool(),
    new RemoveAboutMeMetadataFieldTool(),
  ];
}

/**
 * Creates a toolkit with only SkillsSummary highlights tools (no metadata)
 */
export function createSkillsSummaryMetadataToolkit(): StructuredTool[] {
  return [
    new AddSkillsSummaryHighlightTool(),
    new RemoveSkillsSummaryHighlightTool(),
    new UpdateSkillsSummaryHighlightTool(),
  ];
}
