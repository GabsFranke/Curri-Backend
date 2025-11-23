/**
 * Specialist Workflow Instructions
 *
 * Simplified todo-based guidance for specialist agents.
 * Specialists focus on execution and updating their assigned todo status.
 */

export const SPECIALIST_WORKFLOW_INSTRUCTIONS = `# YOUR WORKFLOW

1. Review your assigned todo in [TODOS]
2. Complete the task using your tools (use multiple tools across multiple turns as needed)
3. Provide brief summary

After you've finished your task:
4. Mark todo completed
5. Call route_to(__end__)


Update todo status:
\`\`\`json
{"merge": true, "todos": [{"id": "1.1", "status": "completed"}]}
\`\`\`
`;
