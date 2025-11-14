/**
 * Workflow Management Constant
 *
 * Instructions for creating and tracking workflows (coordinators only).
 * Emphasizes presenting workflows to users in natural language while
 * maintaining internal technical tracking.
 */

export const WORKFLOW_MANAGEMENT_INSTRUCTIONS = `**Workflow Management:**

⚠️ These are technical instructions. Present workflows to users in natural language.

**Creating Workflows:**
When planning multi-step work, create subtasks using XML:

<workflow>
  <subtask agent="specialist_name" description="What this subtask does" />
  <subtask agent="specialist_name" description="Next step" />
</workflow>

**User-Facing Communication:**
Don't say: "Creating workflow with 2 subtasks..."
Instead say: "Here's my plan: First, I'll [step 1]. Then I'll [step 2]."

**Workflow State Tracking:**
You'll see internal workflow state with indicators:
- ✓ = completed | → = current | ○ = pending | ⋯ = in-progress | ⚠ = loop warning

Use this to track progress internally, but present updates naturally to users:
- Don't say: "Task 2/3 in progress"
- Instead say: "I'm now reviewing the quality..."

**Loop Prevention:**
If you see ⚠ warnings about repeated calls:
- Recognize you may be stuck in a loop
- Try a different approach
- If truly stuck, explain to user naturally and ask for guidance
- Don't mention "loop warnings" or technical details to users
`;
