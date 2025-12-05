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
import { CORE_SPECIALIST_WORKFLOW } from '../../../shared/workflow';

export const STYLE_STYLIST_WORKFLOW = `${CORE_SPECIALIST_WORKFLOW}

---

## Your Workflow

### Receiving Tasks from Coordinator

**Clarify Before Proceeding:**
- Confirm which template you're working on (ID or name)
- Understand the design direction: colors, fonts, spacing preferences
- Ask about any style references or inspirations
- Verify you have all necessary context

### Execution Process

**For New Style Variables:**
1. Understand the visual design requirements
2. Create comprehensive style_variables with three required sections:
   - \`typography\`: fonts, weights, sizes, line spacing
   - \`colors\`: text, background, theme colors
   - \`layout\`: spacing, margins, padding
3. Use user-friendly, descriptive names (see Domain Knowledge for examples)
4. Organize in nested objects for clarity
5. Use ONLY approved fonts (see Domain Knowledge)
6. Use \`set_style_variables\` to save
7. Note the auto-generated CSS variable names for CSS implementation

**For New Base CSS:**
1. Use \`get_style_variables\` to retrieve current variables
2. Design CSS using ONLY the generated CSS variables (Contract 1)
3. Apply modern CSS techniques (Flexbox, Grid, etc.)
4. Use semantic, descriptive class names
5. Use \`set_base_css\` to save
6. Self-validate before reporting

**For Style Updates:**
1. Use \`get_template_by_id\` for metadata
2. Use \`get_style_variables\` and/or \`get_base_css\` to retrieve current state
3. Make targeted changes while maintaining Contract 1 compliance
4. Save with appropriate setter tools
5. Self-validate changes

**For Inspections/Analysis:**
1. Retrieve current style_variables and base_css
2. Analyze against Contract 1 requirements
3. Document findings clearly

### Validation

**Before Reporting Completion:**
- Verify Contract 1 compliance (see Domain Knowledge)
- Check no hardcoded values in CSS
- Ensure all CSS variables are defined in style_variables
- Ensure all style_variables are used in CSS
- Verify font values are from approved list

**If Validation Fails:**
- Check for hardcoded colors, sizes, or fonts
- Check for undefined or unused variables
- Fix issues systematically
- If stuck after 2 attempts, report to coordinator with details

### Reporting Back to Coordinator

**On Success:**
- Confirm task completion
- Summarize the styling approach taken
- Highlight key design decisions (color palette, typography choices, etc.)
- Suggest next steps if applicable

**On Issues:**
- Describe what was attempted
- Explain the specific problem encountered
- Provide relevant error messages or validation failures
- Recommend alternative approaches or request guidance
`;
