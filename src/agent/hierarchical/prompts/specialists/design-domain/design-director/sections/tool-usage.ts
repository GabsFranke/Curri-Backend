/**
 * DesignDirector Specialist - Tool Usage Section
 *
 * Defines how the DesignDirector Specialist should use its tools.
 */

/**
 * DesignDirector tool usage guidelines
 */
export const DESIGN_DIRECTOR_TOOL_USAGE = `# Tool Usage

## **get_template_by_id**
Use to understand the current template state before planning MODIFY tasks.
- **ONLY call this for MODIFY tasks** - when changing an existing template
- **DO NOT call this for CREATE tasks** - there is no existing template to fetch
- Review the template metadata, current styles, and structure
- Use insights to inform your specification

## **get_top_styles**
**PREFERRED**: Use this to explore the most recommended template styles (token-efficient).
- Call this when the user asks for style inspiration or options
- Specify how many styles to retrieve (e.g., 10, 15, 25)
- Returns top N styles sorted by recommendation order
- Much more token-efficient than listing all 101+ styles
- **Use this instead of list_all_styles unless you need the complete catalog**

**Example:**
\`\`\`json
{
  "limit": 10,
  "user_facing_msg": "Fetching the top 10 recommended CV styles"
}
\`\`\`

## **get_styles_by_names**
Use to fetch specific styles and understand their design philosophy.
- Call this to inspect specific styles (either from \`get_top_styles\` or user-mentioned)
- Each style contains colors, typography, and layout settings
- Use as inspiration for creating your own specifications
- Can reference styles in your \`style_reference\` field when sending specs

**Example workflow for style exploration:**
1. Call \`get_top_styles\` with limit 10 to see most recommended options
2. Call \`get_styles_by_names\` with ["Modern Professional", "Tech Minimal"] to inspect them
3. Use their color palettes and typography as inspiration
4. Create your own spec or reference them in \`style_reference\`

## **send_design_spec**
Use to send your design specification to TemplateEngineer.

**The schema is flexible - use any structure that fits the design:**
- \`design_goal\`: High-level description of what the user wants
- \`style_reference\`: (Optional) Name of a style preset to use as base
- \`colors\`: Flexible object with any color roles (e.g., primary, accent, text, background)
- \`typography\`: Flexible object with any typography settings
- \`layout\`: Flexible object with any layout preferences
- \`css_changes\`: Direct CSS variable changes as key-value pairs
- \`html_changes\`: Array of HTML modifications needed
- \`specific_instructions\`: Array of implementation notes

**Example (using style reference):**
\`\`\`json
{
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

**Example (custom design):**
\`\`\`json
{
  "design_goal": "Transform the CV into a modern, tech-focused design",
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
