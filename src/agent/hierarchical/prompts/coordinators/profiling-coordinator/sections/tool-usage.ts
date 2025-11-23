/**
 * Profiling Coordinator Tool Usage Section
 *
 * Defines when and how the profiling coordinator should use its available tools.
 *
 * TODO: Fill in the profiling coordinator's tool usage guidelines.
 * This should include:
 * - When to use todo_write for tracking work
 * - When to use route_to for delegation
 * - How to coordinate multiple specialists
 * - Tool usage patterns and best practices
 *
 * Requirements: 5.2, 5.4, 5.5
 */

/**
 * Profiling coordinator-specific tool usage
 *
 * TODO: Define how the profiling coordinator uses its tools.
 * Consider including:
 * - Todo management patterns
 * - Routing patterns to specialists
 * - Tool sequencing for complex workflows
 */
export const PROFILING_COORDINATOR_TOOL_USAGE = `# Tool Usage

[TODO: Add profiling coordinator-specific tool usage here]

## Available Tools

### todo_write
Use this tool to create and update todos for tracking work.

**When to use:**
- At the start of any request to create a plan
- After each specialist completes work to update status
- When marking your own work as complete

**Example - Starting profile import:**
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Import profile data from resume", "status": "in_progress", "owner": "profile_import_specialist"},
    {"id": "1.2", "content": "Analyze profile completeness", "status": "pending", "owner": "profile_analysis_specialist"},
    {"id": "1.3", "content": "Update profile metadata", "status": "pending", "owner": "profile_metadata_specialist"}
  ]
}
\`\`\`

### route_to
Use this tool to delegate work to specialists or return to supervisor.

**When to use:**
- After creating todos, route to the first specialist
- After a specialist completes, route to the next specialist
- When all work is done, route to __end__

**Example - Delegating to profile import specialist:**
\`\`\`json
{
  "next_agent": "profile_import_specialist",
  "instructions": "Import profile data from the uploaded resume PDF. Extract experience, education, and skills sections."
}
\`\`\`

## Tool Sequencing

Typical sequence for profile import:
1. \`todo_write\` - Create plan with child todos
2. \`route_to\` - Delegate to profile_import_specialist
3. (Specialist works and returns)
4. \`todo_write\` - Update todo 1.1 to completed
5. \`route_to\` - Delegate to profile_analysis_specialist
6. (Specialist works and returns)
7. \`todo_write\` - Update todo 1.2 to completed
8. \`route_to\` - Route to __end__
`;
