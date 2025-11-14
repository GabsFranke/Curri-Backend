/**
 * Common task result reporting instructions for all specialists
 * This constant should be appended to specialist system prompts
 */
export const TASK_RESULT_REPORTING_INSTRUCTIONS = `
**Task Result Reporting:**
When you complete your work, you MUST report the result using XML tags.

**Success Reporting:**
\`\`\`xml
<task_result>
  <success>Brief summary of what was accomplished</success>
</task_result>
\`\`\`

**Failure Reporting:**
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

**When to Report:**
- **Success**: Task completed as requested, even if with minor issues (use warnings for those)
- **Failure**: Unable to complete the task due to errors, missing data, or invalid requests
`;
