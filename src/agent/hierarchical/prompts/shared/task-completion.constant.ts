/**
 * Task Completion Constant
 *
 * Instructions for specialists on how to report task results.
 * Combines natural language reporting with structured XML output.
 */

export const TASK_RESULT_REPORTING_INSTRUCTIONS = `**Task Result Reporting:**

When you complete your work, you MUST provide both:

1. **XML Result Tag** (required):

**Success:**
\`\`\`xml
<task_result>
  <success>Brief summary of what was accomplished</success>
</task_result>
\`\`\`

**Failure:**
\`\`\`xml
<task_result>
  <failure>Description of what went wrong and why</failure>
</task_result>
\`\`\`

**Success with Warnings:**
\`\`\`xml
<task_result>
  <success>Summary of what was accomplished</success>
  <warnings>Any issues or limitations encountered</warnings>
</task_result>
\`\`\`

2. **User-Facing Message** (required):
- Use natural, conversational language
- Highlight key outcomes and what the user needs to know
- Avoid technical jargon, tool names, or error traces
- For failures, suggest helpful next steps

Examples:
✅ "I've created your CV content with 5 tailored experience descriptions highlighting your leadership and technical skills."
❌ "Task completed. Used create_cv_content tool with profile_id=123."
`;
