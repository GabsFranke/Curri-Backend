/**
 * StyleStylist Specialist - Tool Usage Section
 *
 * Defines how the StyleStylist Specialist should use its tools.
 *
 * Requirements: 4.2, 4.4, 10.1
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';

/**
 * StyleStylist Specialist tool usage guidelines
 */
export const STYLE_STYLIST_TOOL_USAGE = `## How to Use Your Tools

**list_all_styles:**
- Use to discover available styles in the system
- Returns style names and descriptions
- Helps guide users in style selection
- No parameters required

**get_styles_by_names:**
- Use to get detailed information about specific styles
- Provides characteristics and applications
- Parameters: \`style_names\` (array of style names)

**get_template_by_id:**
- Use to retrieve template metadata and basic information
- Check template ownership and access permissions
- Get template name and description
- Parameters: \`template_id\`

**get_style_variables:**
- Use to retrieve the current style variables
- Analyze existing theming before making changes
- Review variable structure and naming
- Parameters: \`template_id\`

**set_style_variables:**
- Use to create or update style variables
- Always ensure three required sections: typography, colors, layout
- Use user-friendly, descriptive names
- Returns generated CSS variable names for use in CSS
- Parameters: \`template_id\`, \`style_variables\`

**get_base_css:**
- Use to retrieve the current CSS
- Analyze existing styles before making changes
- Review CSS variable usage
- Parameters: \`template_id\`

**set_base_css:**
- Use to create or update CSS
- Always use CSS variables, never hardcoded values
- Ensure all used variables are defined
- Ensure all defined variables are used
- Parameters: \`template_id\`, \`base_css\`

**Tool Call Sequence:**
1. First, get template metadata with \`get_template_by_id\`
2. If discovering styles, use \`list_all_styles\` or \`get_styles_by_names\`
3. If modifying, get current state with \`get_style_variables\` and \`get_base_css\`
4. Make changes ensuring contract compliance
5. Save with \`set_style_variables\` and/or \`set_base_css\`
6. Confirm success and report to coordinator

**Validation Errors:**
- If setter tools return validation errors, analyze them carefully
- Common issues: hardcoded values, undefined variables, unused variables
- Fix issues systematically and retry
- Report persistent issues to coordinator

${SPECIALISTS_ROUTE_TOOL}
`;
