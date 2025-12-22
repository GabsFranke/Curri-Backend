/**
 * @file Defines shared routing instructions for specialist agents.
 *
 * These instructions are intended for specialists that operate non-interactively
 * by default but may require user input in exceptional cases.
 *
 * This guidance should NOT be used for specialists with complex, state-dependent
 * conversational logic, such as the ProfileInterviewerSpecialist.
 */
export const SPECIALISTS_ROUTE_TOOL = `### Routing Tool

**Always include task_status and completed_todos when routing:**

- **route_to(__end__, task_status="completed", completed_todos=["1.1", "1.2"])**: Task(s) finished successfully. List ALL todo IDs you completed.
- **route_to(__end__, task_status="failed")**: Task could not be completed. Explain what went wrong in reasoning.
- **route_to(wait_for_user, task_status="in_progress")**: You need user input to continue. Always explain what you need before pausing.
- **route_to(wait_for_user, task_status="blocked")**: Cannot proceed due to missing information or unresolved issue.

**About completed_todos:**
- You can see todos in your system prompt (look for the todo list)
- If you completed multiple todos, list them ALL (e.g., ["1.1", "1.2", "1.3"])
- If you only completed one, list it (e.g., ["1.1"])
- This helps the coordinator track progress accurately

**CRITICAL**: Always set task_status and completed_todos when routing. The coordinator needs to know what you finished.`;
