import { z } from 'zod';
import { createSendMessageTool } from '../send-specialist-message.tool';

/**
 * Simplified schema for rich markdown design specifications
 * Enables full creative freedom for describing visual designs
 */

/**
 * Schema for the complete design specification
 * Intentionally flexible to allow the DesignDirector agent to make creative decisions
 * and leverage the full range of available styles (101+ presets)
 */
const designSpecSchema = z.object({
  design_specification: z
    .string()
    .describe(
      'Comprehensive design specification in rich markdown format.\n\n' +
        'Include:\n' +
        '- **Visual Concept**: Overall design vision and goals\n' +
        '- **Background & Atmosphere**: Gradients, colors, textures, mood\n' +
        '- **Decorative Elements**: Geometric shapes, curved lines, patterns, SVG elements\n' +
        '- **Typography**: Font choices, personality, hierarchy, sizing philosophy\n' +
        '- **Layout Composition**: Structure, columns, asymmetry, visual flow (use ASCII diagrams if helpful)\n' +
        '- **Visual Components**: Skill bars, badges, progress indicators, special elements\n' +
        '- **Color Palette**: All colors with their purpose and usage\n' +
        '- **Design Tokens Foundation**: Key values for typography, spacing, borders, shadows\n' +
        '- **Mood & Feel**: Keywords describing the emotional/visual impact\n\n' +
        'Use rich descriptions, visual language, and be creative. The Engineer will translate your vision into code.',
    ),
});

/**
 * Tool for DesignDirector to send design specifications to TemplateEngineer
 *
 * Flow:
 * 1. User requests a design change (e.g., "make it more modern")
 * 2. DesignDirector analyzes the request and creates a structured specification
 * 3. DesignDirector calls this tool to send the spec to TemplateEngineer
 * 4. TemplateEngineer receives the spec and implements the changes using HTML/CSS tools
 *
 * Note: Schemas are intentionally flexible to allow creative freedom and
 * leverage the full range of available styles (101+ presets).
 */
export const sendDesignSpecTool = createSendMessageTool(
  'send_design_spec',
  'design_director',
  'template_engineer',
  'design_specification',
  designSpecSchema,
  'Send a comprehensive design specification to TemplateEngineer for implementation. ' +
    'Use rich markdown format to describe the visual concept, layout, colors, typography, ' +
    'decorative elements, and mood. Be creative and detailed - the Engineer will translate ' +
    'your vision into code.',
);
