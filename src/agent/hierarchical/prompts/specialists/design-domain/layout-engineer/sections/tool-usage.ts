/**
 * LayoutEngineer Specialist - Tool Usage Section
 *
 * Defines how the LayoutEngineer Specialist should use its tools.
 *
 * Requirements: 4.1, 4.3, 10.1
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';

/**
 * LayoutEngineer Specialist tool usage guidelines
 */
export const LAYOUT_ENGINEER_TOOL_USAGE = `## How to Use Your Tools

**get_template_by_id:**
- Use to retrieve template metadata and basic information
- Check template ownership and access permissions
- Get template name and description

**get_html_template:**
- Use to retrieve the current HTML structure
- Analyze existing templates before making changes
- Review contract compliance of existing templates
- Parameters: \`template_id\`

**set_html_template:**
- Use to create or update HTML template structure
- Always validate contracts before calling this tool
- Ensure all required sections are included
- Ensure all data-editable elements have proper data-path
- Ensure deletable items have proper container structure
- Parameters: \`template_id\`, \`html_template\`

**Tool Call Sequence:**
1. First, get template metadata with \`get_template_by_id\`
2. If modifying, get current HTML with \`get_html_template\`
3. Make changes ensuring contract compliance
4. Save with \`set_html_template\`
5. Confirm success and report to coordinator

**Validation Errors:**
- If \`set_html_template\` returns validation errors, analyze them carefully
- Common issues: missing sections, incorrect data-path, missing deletable attributes
- Fix issues systematically and retry
- Report persistent issues to coordinator

${SPECIALISTS_ROUTE_TOOL}
`;
