import { z } from 'zod';

// Schema for section types that support metadata and highlights
export const sectionTypeSchema = z.enum([
  'experience',
  'education',
  'projects',
  'certifications',
  'awards',
  'publications',
  'volunteer',
]);

export type SectionType = z.infer<typeof sectionTypeSchema>;

// Single Record Section Schemas (AboutMe + SkillsSummary)

// AboutMe Highlights Tools
export const addAboutMeHighlightSchema = z.object({
  highlight: z.string().min(1).describe('The highlight text to add'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding highlight to your About Me section"',
    ),
});

export const removeAboutMeHighlightSchema = z.object({
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to remove'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Removing highlight from your About Me section"',
    ),
});

export const updateAboutMeHighlightSchema = z.object({
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to update'),
  newHighlight: z.string().min(1).describe('The new highlight text'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating highlight in your About Me section"',
    ),
});

// AboutMe Metadata Tools
export const addAboutMeMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name'),
  value: z
    .string()
    .describe('The metadata field value (as JSON string if complex)'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Adding metadata to your About Me section"',
    ),
});

export const updateAboutMeMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to update'),
  value: z
    .string()
    .describe('The new metadata field value (as JSON string if complex)'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating metadata in your About Me section"',
    ),
});

export const removeAboutMeMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to remove'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Removing metadata from your About Me section"',
    ),
});

// SkillsSummary Highlights Tools
export const addSkillsSummaryHighlightSchema = z.object({
  highlight: z.string().min(1).describe('The highlight text to add'),
});

export const removeSkillsSummaryHighlightSchema = z.object({
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to remove'),
});

export const updateSkillsSummaryHighlightSchema = z.object({
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to update'),
  newHighlight: z.string().min(1).describe('The new highlight text'),
});

// SkillsSummary Metadata Tools
export const addSkillsSummaryMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name'),
  value: z
    .string()
    .describe('The metadata field value (as JSON string if complex)'),
});

export const updateSkillsSummaryMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to update'),
  value: z
    .string()
    .describe('The new metadata field value (as JSON string if complex)'),
});

export const removeSkillsSummaryMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to remove'),
});

// Multi-Item Section Schemas (with itemId)

// Multi-Item Highlights Tools
export const addSectionHighlightSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  highlight: z.string().min(1).describe('The highlight text to add'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., section name) to help users understand the action. ' +
        'Example: "Adding highlight to your work experience"',
    ),
});

export const removeSectionHighlightSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to remove'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., section name) to help users understand the action. ' +
        'Example: "Removing highlight from your education"',
    ),
});

export const updateSectionHighlightSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to update'),
  newHighlight: z.string().min(1).describe('The new highlight text'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., section name) to help users understand the action. ' +
        'Example: "Updating highlight in your projects section"',
    ),
});

// Multi-Item Metadata Tools
export const addSectionMetadataFieldSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  field: z.string().min(1).describe('The metadata field name'),
  value: z
    .string()
    .describe('The metadata field value (as JSON string if complex)'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., section name, field name) to help users understand the action. ' +
        'Example: "Adding metadata to your work experience"',
    ),
});

export const updateSectionMetadataFieldSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  field: z.string().min(1).describe('The metadata field name to update'),
  value: z
    .string()
    .describe('The new metadata field value (as JSON string if complex)'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., section name, field name) to help users understand the action. ' +
        'Example: "Updating metadata in your education section"',
    ),
});

export const removeSectionMetadataFieldSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  field: z.string().min(1).describe('The metadata field name to remove'),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., section name, field name) to help users understand the action. ' +
        'Example: "Removing metadata from your certifications"',
    ),
});
