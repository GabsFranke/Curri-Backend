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
});

export const removeAboutMeHighlightSchema = z.object({
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to remove'),
});

export const updateAboutMeHighlightSchema = z.object({
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to update'),
  newHighlight: z.string().min(1).describe('The new highlight text'),
});

// AboutMe Metadata Tools
export const addAboutMeMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name'),
  value: z.string().describe('The metadata field value (as JSON string if complex)'),
});

export const updateAboutMeMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to update'),
  value: z.string().describe('The new metadata field value (as JSON string if complex)'),
});

export const removeAboutMeMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to remove'),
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
  value: z.string().describe('The metadata field value (as JSON string if complex)'),
});

export const updateSkillsSummaryMetadataFieldSchema = z.object({
  field: z.string().min(1).describe('The metadata field name to update'),
  value: z.string().describe('The new metadata field value (as JSON string if complex)'),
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
});

export const removeSectionHighlightSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  highlightIndex: z
    .number()
    .int()
    .min(0)
    .describe('The index of the highlight to remove'),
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
});

// Multi-Item Metadata Tools
export const addSectionMetadataFieldSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  field: z.string().min(1).describe('The metadata field name'),
  value: z.string().describe('The metadata field value (as JSON string if complex)'),
});

export const updateSectionMetadataFieldSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  field: z.string().min(1).describe('The metadata field name to update'),
  value: z.string().describe('The new metadata field value (as JSON string if complex)'),
});

export const removeSectionMetadataFieldSchema = z.object({
  sectionType: sectionTypeSchema.describe('The profile section type'),
  itemId: z.string().describe('The UUID of the specific item'),
  field: z.string().min(1).describe('The metadata field name to remove'),
});
