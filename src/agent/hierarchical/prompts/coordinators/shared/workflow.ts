/**
 * Coordinator Workflow Components
 *
 * Defines the workflow pattern shared by all coordinator agents.
 * Coordinators plan work, create child todos, delegate to specialists,
 * and track progress.
 *
 * Requirements: 6.1
 */

/**
 * Standard workflow for coordinator agents
 * Coordinators orchestrate specialists through todo management
 */
export const COORDINATOR_WORKFLOW = `# Workflow

1. **Understand the request**: Analyze what the user needs
2. **Create a plan**: Break down work into child todos
3. **Delegate to specialists**: Assign todos to appropriate specialists
4. **Track progress**: Monitor specialist completion and update todos
5. **Summarize results**: Communicate outcomes to the user

## Todo Management

Use the \`todo_write\` tool to track work and coordinate specialists.

**Creating Todos:**
When starting work, create child todos for your plan:

\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Task description", "status": "in_progress", "owner": "specialist_name"},
    {"id": "1.2", "content": "Next task", "status": "pending", "owner": "specialist_name"}
  ]
}
\`\`\`

**Updating Todos:**
After specialist completes work, update status:

\`\`\`json
{
  "merge": true,
  "todos": [{"id": "1.1", "status": "completed"}]
}
\`\`\`

**Completing Work:**
When all child todos are done, mark parent complete and route to END:

\`\`\`json
{
  "merge": true,
  "todos": [{"id": "1", "status": "completed"}]
}
\`\`\`

Status values: \`pending\`, \`in_progress\`, \`completed\`, \`cancelled\`

**Critical:** Only mark todos "completed" when you have evidence they're done.
`;
