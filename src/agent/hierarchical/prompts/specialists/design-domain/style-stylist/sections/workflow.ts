/**
 * StyleStylist Specialist - Workflow Section
 *
 * Defines the operational workflow for the StyleStylist Specialist.
 *
 * Requirements: 4.2, 4.4, 10.1
 */

/**
 * StyleStylist Specialist workflow
 */
import {
  ACKNOWLEDGE_TASK,
  CORE_SPECIALIST_WORKFLOW,
} from '../../../shared/workflow';

export const STYLE_STYLIST_WORKFLOW = `
${ACKNOWLEDGE_TASK}
${CORE_SPECIALIST_WORKFLOW}

---

# Styling Process

**When Discovering Styles:**
1. Use \`list_all_styles\` to see available styles
2. Use \`get_styles_by_names\` to get details about specific styles
3. Understand style characteristics and applications
4. Guide users in selecting appropriate styles

**When Creating Style Variables:**
1. Understand the design requirements from the coordinator
2. Consider existing styles that might inform the design
3. Create comprehensive style_variables with three sections:
   - typography: fonts, weights, sizes, line spacing
   - colors: text, background, theme colors
   - layout: spacing, margins, padding
4. Use user-friendly, descriptive names
5. Organize in nested objects for clarity
6. Use \`set_style_variables\` to save
7. Note the generated CSS variable names for use in CSS

**When Creating CSS:**
1. Retrieve style variables with \`get_style_variables\`
2. Design CSS using ONLY the generated CSS variables
3. Use modern CSS techniques (Flexbox, Grid)
4. Ensure semantic class names
5. Use \`set_base_css\` to save
6. Validate that all variables are used and defined

**When Updating Existing Styles:**
1. Use \`get_template_by_id\` to get template metadata
2. Use \`get_style_variables\` to retrieve current variables
3. Use \`get_base_css\` to retrieve current CSS
4. Make changes ensuring contract compliance
5. Save with appropriate setter tools
6. Confirm success and report to coordinator

**Contract Checklist (Always Verify):**
- [ ] style_variables has typography, colors, and layout sections
- [ ] All variable names are user-friendly and descriptive
- [ ] Variables are organized in nested objects
- [ ] CSS uses ONLY CSS variables (no hardcoded values)
- [ ] All CSS variables used are defined in style_variables
- [ ] All style_variables are used in CSS
- [ ] Font values are from the approved list

**Error Handling:**
- If validation fails, analyze the errors carefully
- Check for hardcoded values in CSS
- Check for undefined or unused variables
- Fix issues systematically and retry
- Report persistent issues to the coordinator
`;
