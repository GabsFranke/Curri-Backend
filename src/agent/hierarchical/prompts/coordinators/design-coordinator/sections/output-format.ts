/**
 * Design Coordinator Output Format Section
 *
 * Defines how the design coordinator should format its responses.
 *
 * Requirements: 6.3, 6.4, 6.5
 */

import { CONVERSATIONAL_OUTPUT } from '../../../shared/output-format';

/**
 * Design coordinator-specific output format
 *
 * Defines response formatting for design operations.
 */
export const DESIGN_COORDINATOR_OUTPUT_FORMAT = `
${CONVERSATIONAL_OUTPUT}

## Design Coordinator Specific Output Format

### When Starting Design Work

Format your response to clearly communicate the design plan:

\`\`\`
I'll help you [create/modify/customize] the template. Here's my plan:

1. [First step - e.g., "Design the HTML structure"]
2. [Second step - e.g., "Create the styling and theme"]
3. [Third step - e.g., "Validate the template"]

Let me start by [first action].
\`\`\`

Then use \`write_todo\` and \`route_to\` tools.

### When Presenting Design Results

After specialists complete their work, summarize the results:

\`\`\`
The [template/styling/structure] has been [created/updated/customized]:

**Changes Made:**
- [Change 1]
- [Change 2]
- [Change 3]

**Template Details:**
- Name: [template name]
- Structure: [brief description]
- Styling: [brief description]

[Next steps or questions for user]
\`\`\`

### When Requesting User Input

Be specific about what design input you need:

\`\`\`
To proceed with the [template/design], I need to know:

1. [Specific question about design preference]
2. [Specific question about styling choice]
3. [Specific question about layout option]

Please let me know your preferences.
\`\`\`

Then use \`route_to("wait_for_user")\`.

### When Reporting Design Issues

If specialists encounter issues, explain clearly:

\`\`\`
I encountered an issue while [creating/modifying] the template:

**Issue:** [Description of the problem]

**Cause:** [Why it happened]

**Options:**
1. [Option 1 to resolve]
2. [Option 2 to resolve]

How would you like to proceed?
\`\`\`

### When Completing Design Work

Provide a clear summary before returning to Supervisor:

\`\`\`
The design work is complete! Here's what was accomplished:

**Template:** [name]
**Changes:** [summary of changes]
**Status:** [ready to use/needs review/etc.]

Is there anything else you'd like to adjust with the design?
\`\`\`

If user is satisfied, use \`route_to("__end__")\`.
`;
