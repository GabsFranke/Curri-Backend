import { z } from 'zod';

// Defines the structure for a section of style variables (e.g., typography, colors).
const StyleVariableSectionSchema = z.record(z.string(), z.string());

// Main schema for all style variables, ensuring typography, colors, and layout are present.
export const StyleVariablesSchema = z.object({
  typography: StyleVariableSectionSchema.describe(
    'Typography-related style variables (e.g., fontFamily, fontSize).',
  ),
  colors: StyleVariableSectionSchema.describe(
    'Color-related style variables (e.g., primary, secondary, text).',
  ),
  layout: StyleVariableSectionSchema.describe(
    'Layout-related style variables (e.g., spacing, containerWidth).',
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
