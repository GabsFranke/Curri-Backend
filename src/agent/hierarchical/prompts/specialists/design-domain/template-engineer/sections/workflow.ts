/**
 * TemplateEngineer Specialist - Workflow Section
 *
 * Defines the operational workflow for the TemplateEngineer Specialist.
 */

import { CORE_SPECIALIST_WORKFLOW } from '../../../shared/workflow';

/**
 * TemplateEngineer Specialist workflow
 */
export const TEMPLATE_ENGINEER_WORKFLOW = `${CORE_SPECIALIST_WORKFLOW}

---

## Workflow: Iterative Implementation

### 1. Analyze & Plan
- Review the design specification from DesignDirector
- Identify the target template (existing or new)
- **For NEW templates**: Extract style_names from the design specification
- Identify which tools are needed (CSS vs HTML vs Variables)

### 2. Implement Optimistically
- **Fetch current state** (in order of typical dependency):
  1. \`get_html_template\` - Get structure first (if HTML changes needed)
  2. \`get_style_variables\` - Get theming values (if style changes needed)
  3. \`get_base_css\` - Get structural styles (if CSS changes needed)
- **Apply changes** (recommended order):
  1. \`set_html_template\` - Update structure first (validates data-paths, contracts)
  2. \`set_style_variables\` - Update theme values (colors, fonts, spacing)
  3. \`set_base_css\` - Update structural CSS last (can reference new HTML elements)
- **Do not obsess over pre-validation.** The system will catch errors.

### 3. The Validation Loop (Critical)
The \`set_*\` tools run the \`TemplateValidationService\`.
- **IF SUCCESS**: You are done. Report the changes.
- **IF FAILURE**:
  1. **Read the Error**: The tool returns precise error messages (e.g., "Missing data-deletable-item").
  2. **Fix the Issue**: Apply the specific fix requested by the error.
  3. **Retry**: Call the \`set_*\` tool again.

### 4. Report
- Summarize the changes made.
- Confirm that validation passed.
`;
