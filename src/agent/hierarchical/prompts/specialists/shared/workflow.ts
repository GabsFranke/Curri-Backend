/**
 * Specialist Workflow Components
 *
 * Defines the workflow pattern shared by all specialist agents.
 * Specialists execute specific tasks, use tools, and update their todo status.
 *
 * Requirements: 6.1
 */

/**
 * Standard workflow for specialist agents
 * Specialists focus on execution and completing their assigned todo
 */
export const SPECIALIST_WORKFLOW = `# Workflow

1. **Review your assigned todo**: Check the [TODOS] section for your task
2. **Execute the task**: Use your tools to complete the work (use multiple tools across multiple turns as needed)
3. **Provide a brief summary**: Explain what you accomplished

After you've finished your task:
4. **Mark todo completed**: Update the todo status to "completed"
5. **Route to end**: Call \`route_to(__end__)\` to signal completion

## Updating Todo Status

Use the \`todo_write\` tool to mark your todo as completed:

\`\`\`json
{
  "merge": true,
  "todos": [{"id": "1.1", "status": "completed"}]
}
\`\`\`

**Important:**
- Only mark your todo as completed when the work is actually done
- If you encounter issues, explain them before routing to end
- If you need clarification, ask before proceeding
`;
