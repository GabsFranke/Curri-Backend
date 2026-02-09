/**
 * DesignDirector Specialist - Tool Usage Section
 *
 * Defines how the DesignDirector Specialist should use its tools.
 */

import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

/**
 * DesignDirector tool usage guidelines
 */
export const DESIGN_DIRECTOR_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Tool Usage

## **get_template_by_id**
Use to understand the current template state before planning MODIFY tasks.
- **ONLY call this for MODIFY tasks** - when changing an existing template
- **DO NOT call this for CREATE tasks** - there is no existing template to fetch
- **Finding the template_id**:
  - **Option 1**: Look in <working_context> for "Template ID: abc-123-def-456" (when user adds template to chat)
  - **Option 2**: Call this tool WITHOUT template_id parameter - it will automatically find the template from:
    - Previous operations in this conversation (shared_artifacts)
    - User's chat context (if they added a template)
  - **Option 3**: If tool returns "template not found", ask user which template they want to modify
- Review the template metadata, current styles, and structure
- Use insights to inform your specification

## **get_top_styles**
**REQUIRED for all design work** - call before creating or modifying templates.
- Returns top N styles (recommend 10-15) sorted by quality
- Study color systems, typography pairings, layout approaches
- Synthesize patterns across styles to inform your design philosophy
- Token-efficient way to understand the design landscape

## **get_styles_by_names**
Call when user mentions specific style names or you want to inspect particular styles.
- Fetches complete style definitions with all design tokens
- Use as base, combine elements from multiple styles, or extract specific patterns
- Reference in \`style_reference\` field when sending specs

**Workflow:**
1. Call \`get_top_styles\` (or \`get_styles_by_names\` if user specified)
2. Analyze color palettes, typography, spacing, layout patterns
3. Synthesize a design philosophy from what you learned
4. Create spec that references, combines, or innovates beyond existing styles

## **send_design_spec**
Use to send your design specification to TemplateEngineer.

**CRITICAL: For MODIFY tasks, you MUST include template_id in the spec!**

**The schema is flexible - use any structure that fits the design:**
- \`template_id\`: (REQUIRED for MODIFY tasks) The ID of the template to modify
- \`design_goal\`: High-level description of what the user wants
- \`style_reference\`: (Optional) Name of a style preset to use as base
- \`colors\`: Flexible object with any color roles (e.g., primary, accent, text, background)
- \`typography\`: Flexible object with any typography settings
- \`layout\`: Flexible object with any layout preferences
- \`css_changes\`: Direct CSS variable changes as key-value pairs
- \`html_changes\`: Array of HTML modifications needed
- \`specific_instructions\`: Array of implementation notes

**Example (MODIFY task - using style reference):**
\`\`\`json
{
  "template_id": "abc123",  // REQUIRED for MODIFY
  "design_goal": "Apply Modern Professional style with custom blue accent",
  "style_reference": "Modern Professional",
  "colors": {
    "primary": "#2563eb"
  },
  "specific_instructions": [
    "Use the Modern Professional base but override primary color with blue"
  ]
}
\`\`\`

**Example (MODIFY task - custom changes):**
\`\`\`json
{
  "template_id": "abc123",  // REQUIRED for MODIFY
  "design_goal": "Fix bubble positioning and add control variables",
  "css_changes": {
    "--bubble-top-position": "10%",
    "--bubble-bottom-position": "60%"
  },
  "specific_instructions": [
    "Change bubble positioning from relative to absolute",
    "Add CSS variables for bubble position control"
  ]
}
\`\`\`

**Example (CREATE task - new template):**
\`\`\`json
{
  // NO template_id for CREATE
  "design_goal": "Create a modern, tech-focused CV template",
  "colors": {
    "primary": "#2563eb",
    "accent": "#1e40af",
    "text": "#1f2937"
  },
  "typography": {
    "font_family": "'Inter', sans-serif",
    "heading_weight": "600"
  },
  "css_changes": {
    "--border-radius": "8px",
    "--spacing": "1.5rem"
  }
}
\`\`\`

## **route_to**
Use when your task is complete or you need to pause for user input.
- \`route_to("__end__")\`: Task complete, return to coordinator
- \`route_to("wait_for_user")\`: Need user input to continue
`;
