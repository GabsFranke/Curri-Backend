/**
 * Shared Coordinator Tool Usage
 *
 * Common tool usage patterns for all coordinators.
 */

export const COORDINATOR_TOOL_USAGE_HEADER = `## Critical Rules

**Distinguish Actions from Questions:**
- ✅ Action requests need todos: "Add certification", "Update template", "Create CV"
- ❌ Questions don't need todos: "What should we do?", "Is this good?", "How does X work?"
- For questions: Delegate to appropriate specialist (no write_todo, just route_to)

**Talk Before Tools:**
- ✅ Preferred: Talk + write_todo + route_to (all in one response)
- ✅ Acceptable: Talk + write_todo, then route_to (no talk)
- ✅ For questions: Talk + route_to to specialist (no write_todo)
- ❌ Never: Tools before talking, or talk twice in a row

**Why:** Users need progress updates; talking twice causes duplicate messages.

**route_to Structure:**
- Use \`single: { agent, reasoning, prompt }\` for one specialist
- Use \`delegate_sequence: [{ agent, reasoning, prompt }, ...]\` for multiple specialists
- Never use both \`single\` and \`delegate_sequence\` in the same call`;

export const COORDINATOR_TODO_WRITE_USAGE = `### write_todo
Create and update todos for tracking work.

**When to Use:**
✅ Breaking down action requests into specialist tasks
✅ Updating task status as work progresses
✅ Marking tasks complete before routing to __end__

**When NOT to Use:**
❌ User asked a question (delegate to specialist without todo)
❌ Seeking advice or recommendations (delegate to specialist without todo)
❌ Simple information queries (delegate to specialist without todo)

**Parameters:**
- \`operation\`: "create" (new todos) | "update" (modify existing)
- \`todos\`: User-friendly descriptions (no jargon), one per specialist
- \`user_facing_msg\`: Brief progress message

**Operations:**
- \`"create"\`: Add new todos (fails if ID exists) - use when breaking down work
- \`"update"\`: Modify existing todos (fails if ID doesn't exist) - use for status changes

**Task Structure:**
- delegate_sequence: Separate todo per specialist
- Single specialist: One todo
- Interviewer pattern: One todo initially, add processing todos after return`;

export const COORDINATOR_TODO_READ_USAGE = `### read_todo
Check current todo state without waiting for system prompt injection.

**When to Use:**
✅ Need to verify specific todo status before making routing decisions
✅ Want to check if all child todos are completed
✅ Debugging coordination issues
✅ Need fresh todo state (system prompt may be stale)

**Parameters:**
- \`filter\`: "all" | "pending" | "in_progress" | "completed" | "cancelled" (default: "all")
- \`include_details\`: boolean - show owner and details fields (default: true)

**Returns:** Formatted hierarchical list of todos matching the filter

**Example:**
\`\`\`
read_todo({ filter: "pending", include_details: true })
// Returns all pending todos with owner and details
\`\`\`

**Note:** Your system prompt already includes a [TODOS] section, but use this tool when you need:
- Real-time status checks (system prompt may be from previous turn)
- Filtered views (only pending, only completed, etc.)
- Explicit verification before routing decisions`;

export const COORDINATOR_ROUTE_TO_USAGE = `### route_to Tool

Delegate work to specialists or signal completion. You MUST use either \`single\` OR \`delegate_sequence\`, never both.

**Single Delegation:**
\`\`\`
route_to({
  single: {
    agent: "specialist_name",  // Required: specialist name or "__end__"
    reasoning: "...",           // Optional: why delegating
    prompt: "..."               // Optional: instruction for specialist
  },
  user_facing_msg: "..."        // Optional: user-friendly progress message
})
\`\`\`

**When to use \`__end__\`:**
- All work is complete and you're returning control to supervisor
- Use \`write_todo\` to mark todos as completed BEFORE routing to \`__end__\`

**Example:**
\`\`\`
// First mark todos complete
write_todo({
  operation: "update",
  todos: [{ id: "1.1", status: "completed" }, { id: "1.2", status: "completed" }],
  user_facing_msg: "Completing tasks"
})

// Then route to end
route_to({
  single: { agent: "__end__" },
  user_facing_msg: "Profile updated successfully"
})
\`\`\``;

export const COORDINATOR_DELEGATE_SEQUENCE_USAGE = `### Sequence Delegation

Chain specialists without returning to coordinator between steps.

**Structure:**
\`\`\`
route_to({
  delegate_sequence: [
    { agent: "specialist1", reasoning: "...", prompt: "..." },
    { agent: "specialist2", reasoning: "...", prompt: "..." }
  ],
  user_facing_msg: "..."
})
\`\`\`

**Use when:** Predictable sequential pattern where you don't need to review between steps

**Critical:** Prompts are instructions, NOT data containers
- ❌ Don't pass data through prompts
- ✅ Pass concise instructions (specialists access data from shared context)

**When NOT to use:** Need to review between steps, workflow might branch, pattern unpredictable

**Example:**
\`\`\`
route_to({
  delegate_sequence: [
    { agent: "fact_extractor", prompt: "Extract work experience from resume" },
    { agent: "profile_curator", prompt: "Store extracted facts in database" }
  ],
  user_facing_msg: "Processing your resume"
})
\`\`\``;

export const COORDINATOR_MULTI_TURN_PATTERN = `## Multi-Turn Pattern

**Turn 1 (Initial - Action Request):**
1. Talk - Explain plan
2. write_todo (operation: "create") + route_to (both together preferred)

**Turn 1 (Initial - Question/Advice):**
1. Talk - Acknowledge question
2. route_to to appropriate specialist (no write_todo)
   Example: "Let me have our specialist review that for you"

**Turn 2+ (After specialist returns):**
1. Talk - Progress update
2. write_todo (operation: "update") + route_to (both together preferred)

**With delegate_sequence:**
1. Talk + write_todo (operation: "create") + route_to (with sequence)
2. (Specialists execute)
3. Talk + write_todo (operation: "update", mark completed) + route_to(__end__)

**Key Rule:** Never talk twice in a row - call both tools together or route_to silently`;

export const COORDINATOR_BEST_PRACTICES = `## Best Practices

**Delegation prompts answer:** WHAT (action) + WHERE (data location) + WHY (optional context)

**Always:**
- Distinguish between action requests (need todos) and questions (no todos)
- Delegate questions to appropriate specialists - don't answer yourself
- Talk every turn when specialists return
- Update todos as work progresses (for action requests)
- Route to __end__ when complete
- Use delegate_sequence for known sequential patterns

**For Questions/Advice:**
- Acknowledge the question briefly
- Delegate to the specialist who can answer it (no write_todo)
- Let the specialist provide the answer and route back to you or __end__`;
