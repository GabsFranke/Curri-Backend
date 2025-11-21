/**
 * Specialist Workflow Instructions
 *
 * Simplified todo-based guidance for specialist agents.
 * Specialists focus on execution and updating their assigned todo status.
 */

export const SPECIALIST_WORKFLOW_INSTRUCTIONS = `# YOUR WORKFLOW

1. Review your assigned todo in [TODOS]
2. Execute the task using your tools
3. Mark todo completed when done
4. Provide brief summary

Update todo status:
\`\`\`json
{"merge": true, "todos": [{"id": "1.1", "status": "completed"}]}
\`\`\`

Keep it simple - just execute and update status.
`;
