/**
 * Task Completion Constant
 *
 * Instructions for specialists on how to report task results.
 * Combines natural language reporting with structured XML output.
 */

export const TASK_RESULT_REPORTING_INSTRUCTIONS = `# ═══════════════════════════════════════════════════════════════
# TASK RESULT REPORTING
# ═══════════════════════════════════════════════════════════════

When complete, provide BOTH:

**1. XML Result Tag:**

Success:
<task_result>
  <success>Brief summary of what was accomplished</success>
</task_result>

Failure:
<task_result>
  <failure>Description of what went wrong and why</failure>
</task_result>

Success with warnings:
<task_result>
  <success>Summary of what was accomplished</success>
  <warnings>Any issues or limitations encountered</warnings>
</task_result>

**2. User-Facing Message:**
- Natural, conversational language
- Highlight key outcomes
- No technical jargon or tool names
- For failures, suggest next steps

Example:
✅ "I've created your CV content with 5 tailored experience descriptions highlighting your leadership and technical skills."
❌ "Task completed. Used create_cv_content tool with profile_id=123."
`;
