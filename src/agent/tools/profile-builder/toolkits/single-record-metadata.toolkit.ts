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
  AddSkillsSummaryMetadataFieldTool,
  UpdateSkillsSummaryMetadataFieldTool,
  RemoveSkillsSummaryMetadataFieldTool,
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

    // SkillsSummary Tools
    new AddSkillsSummaryHighlightTool(),
    new RemoveSkillsSummaryHighlightTool(),
    new UpdateSkillsSummaryHighlightTool(),
    new AddSkillsSummaryMetadataFieldTool(),
    new UpdateSkillsSummaryMetadataFieldTool(),
    new RemoveSkillsSummaryMetadataFieldTool(),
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
 * Creates a toolkit with only SkillsSummary metadata and highlights tools
 */
export function createSkillsSummaryMetadataToolkit(): StructuredTool[] {
  return [
    new AddSkillsSummaryHighlightTool(),
    new RemoveSkillsSummaryHighlightTool(),
    new UpdateSkillsSummaryHighlightTool(),
    new AddSkillsSummaryMetadataFieldTool(),
    new UpdateSkillsSummaryMetadataFieldTool(),
    new RemoveSkillsSummaryMetadataFieldTool(),
  ];
}
