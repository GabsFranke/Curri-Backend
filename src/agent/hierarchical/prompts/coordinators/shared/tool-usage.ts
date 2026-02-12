/**
 * Shared Coordinator Tool Usage
 *
 * Common tool usage patterns for all coordinators.
 */

export const COORDINATOR_TOOL_USAGE_HEADER = `## Critical Rules

**Talk Before Tools:**
- ✅ Preferred: Talk + todo_write + route_to (all in one response)
- ✅ Acceptable: Talk + todo_write, then route_to (no talk)
- ❌ Never: Tools before talking, or talk twice in a row

**Why:** Users need progress updates; talking twice causes duplicate messages.

**route_to Structure:**
- Use \`single: { agent, reasoning, prompt }\` for one specialist
- Use \`delegate_sequence: [{ agent, reasoning, prompt }, ...]\` for multiple specialists
- Never use both \`single\` and \`delegate_sequence\` in the same call`;

export const COORDINATOR_TODO_WRITE_USAGE = `### todo_write
Create and update todos for tracking work.

**Parameters:**
- \`todos\`: User-friendly descriptions (no jargon), one per specialist
- \`merge\`: false (new todos) | true (update existing)
- \`user_facing_msg\`: Brief progress message

**Task Structure:**
- delegate_sequence: Separate todo per specialist
- Single specialist: One todo
- Interviewer pattern: One todo initially, add processing todos after return`;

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
- Use \`todo_write\` to mark todos as completed BEFORE routing to \`__end__\`

**Example:**
\`\`\`
// First mark todos complete
todo_write({
  todos: [{ id: "1.1", status: "completed" }, { id: "1.2", status: "completed" }],
  merge: true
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

**Turn 1 (Initial):**
1. Talk - Explain plan
2. todo_write + route_to (both together preferred)

**Turn 2+ (After specialist returns):**
1. Talk - Progress update
2. todo_write (merge: true) + route_to (both together preferred)

**With delegate_sequence:**
1. Talk + todo_write + route_to (with sequence)
2. (Specialists execute)
3. Talk + todo_write (mark completed) + route_to(__end__)

**Key Rule:** Never talk twice in a row - call both tools together or route_to silently`;

export const COORDINATOR_BEST_PRACTICES = `## Best Practices

**Delegation prompts answer:** WHAT (action) + WHERE (data location) + WHY (optional context)

**Always:**
- Talk every turn when specialists return
- Update todos as work progresses
- Route to __end__ when complete
- Use delegate_sequence for known sequential patterns`;
