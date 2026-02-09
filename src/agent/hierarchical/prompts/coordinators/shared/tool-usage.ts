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

**Why:** Users need progress updates; talking twice causes duplicate messages.`;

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

export const COORDINATOR_ROUTE_TO_USAGE = `### route_to
Delegate work to specialists or signal completion.

**Parameters:**
- \`prompt\`: WHAT to do + WHERE data is (1-3 sentences, let specialist figure out HOW)
- \`user_facing_msg\`: User-friendly progress description
- \`next\`: Specialist name or \`__end__\``;

export const COORDINATOR_DELEGATE_SEQUENCE_USAGE = `### delegate_sequence (Advanced)
Chain specialists without returning to coordinator between steps.

**Use when:** Predictable sequential pattern where you don't need to review between steps

**Critical:** Prompts are instructions, NOT data containers
- ❌ Don't pass data through prompts
- ✅ Pass concise instructions (specialists access data from shared context)

**When NOT to use:** Need to review between steps, workflow might branch, pattern unpredictable`;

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
