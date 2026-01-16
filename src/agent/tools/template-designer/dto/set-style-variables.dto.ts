import { z } from 'zod';
import type { StyleVariables as StyleVariablesType } from 'src/cv/style-generation.service';

// Re-export StyleVariables from style-generation.service for convenience
export type { StyleVariables } from 'src/cv/style-generation.service';

// Gemini-compatible schema using arrays instead of z.record()
// This avoids "Proto field is not repeating" errors with Gemini API
// Note: Schemas are inlined to avoid $ref which Gemini doesn't support

// Gemini-compatible schema for style variables (uses arrays with inlined schemas)
const StyleVariablesSchemaForGemini = z.object({
  typography: z
    .array(
      z.object({
        key: z
          .string()
          .describe('Variable name (e.g., fontFamily, primary, spacing)'),
        value: z
          .string()
          .describe('Variable value as string (numbers will be converted)'),
      }),
    )
    .describe(
      'Typography-related style variables (e.g., fontFamily, fontSize). Supports nested objects like font_family.headings.',
    ),
  colors: z
    .array(
      z.object({
        key: z
          .string()
          .describe('Variable name (e.g., fontFamily, primary, spacing)'),
        value: z
          .string()
          .describe('Variable value as string (numbers will be converted)'),
      }),
    )
    .describe(
      'Color-related style variables (e.g., primary, secondary, text). Supports nested objects like text.headings.',
    ),
  layout: z
    .array(
      z.object({
        key: z
          .string()
          .describe('Variable name (e.g., fontFamily, primary, spacing)'),
        value: z
          .string()
          .describe('Variable value as string (numbers will be converted)'),
      }),
    )
    .describe(
      'Layout-related style variables including spacing, margins, and page settings. ' +
        'The page object (layout.page) controls page margins (margin_top, margin_bottom, margin_left, margin_right) ' +
        'and page break behavior (allow_section_breaks, allow_item_breaks booleans). ' +
        'Supports nested objects like margins.between_items or page.margin_top.',
    ),
});

// Export the Gemini-compatible schema for tool definition
export const StyleVariablesSchema = StyleVariablesSchemaForGemini;

export const SetStyleVariablesDtoSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template to set style variables for.'),
  style_variables: StyleVariablesSchema.describe(
    "An object defining the template's theme (typography, colors, layout).",
  ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., template names) to help users ' +
        'understand the action. Example: "Configuring template theme variables"',
    ),
});

// Type for the Gemini-compatible input (array format)
export type SetStyleVariablesDtoInput = z.infer<
  typeof SetStyleVariablesDtoSchema
>;

// Type for internal use (record format)
export interface SetStyleVariablesDto {
  template_id: string;
  style_variables: StyleVariablesType;
}
