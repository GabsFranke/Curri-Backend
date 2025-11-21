/**
 * Todo Management Constant
 *
 * Instructions for creating and managing hierarchical todos (coordinators only).
 * Replaces the workflow XML system with a simpler tool-based approach.
 */

export const TODO_MANAGEMENT_INSTRUCTIONS = `# TODO MANAGEMENT

Use \`todo_write\` tool to track work and coordinate specialists.

**Creating Todos:**
When starting work, create child todos for your plan:

\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Extract resume data", "status": "in_progress", "owner": "profile_import_specialist"},
    {"id": "1.2", "content": "Analyze completeness", "status": "pending", "owner": "profile_analysis_specialist"}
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
When all child todos done, mark parent complete and route to END:

\`\`\`json
{
  "merge": true,
  "todos": [{"id": "1", "status": "completed"}]
}
\`\`\`

Status values: pending, in_progress, completed, cancelled

**Critical:** Only mark todos "completed" when you have evidence they're done.
`;
