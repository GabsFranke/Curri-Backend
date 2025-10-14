import { z } from 'zod';

// Defines the structure for a section of style variables (e.g., typography, colors).
// This supports both nested objects and primitive string values.
const StyleVariableSectionSchema = z.record(
  z.string(),
  z.union([
    z.string(),
    z.number(),
    z.record(z.string(), z.union([z.string(), z.number()])),
  ]),
);

// Main schema for all style variables, ensuring typography, colors, and layout are present.
export const StyleVariablesSchema = z.object({
  typography: StyleVariableSectionSchema.describe(
    'Typography-related style variables (e.g., fontFamily, fontSize). Supports nested objects like font_family.headings.',
  ),
  colors: StyleVariableSectionSchema.describe(
    'Color-related style variables (e.g., primary, secondary, text). Supports nested objects like text.headings.',
  ),
  layout: StyleVariableSectionSchema.describe(
    'Layout-related style variables (e.g., spacing, containerWidth). Supports nested objects like margins.between_items.',
  ),
});

export const SetStyleVariablesDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set style variables for.'),
  style_variables: StyleVariablesSchema.describe(
    "An object defining the template's theme (typography, colors, layout).",
  ),
});

export type SetStyleVariablesDto = z.infer<typeof SetStyleVariablesDtoSchema>;
export type StyleVariables = z.infer<typeof StyleVariablesSchema>;
