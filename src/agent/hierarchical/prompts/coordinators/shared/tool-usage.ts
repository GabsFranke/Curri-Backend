/**
 * Shared Coordinator Tool Usage
 *
 * Common tool usage patterns for all coordinators.
 */

export const COORDINATOR_TOOL_USAGE_HEADER = `⚠️ **CRITICAL: Talk Before Tools - EVERY TURN** ⚠️

In EVERY turn (including when specialists return to you), you MUST talk to the user BEFORE using tools.

**Correct Order (Every Turn):**
1. 💬 Talk to user: Provide update or explain next step
2. 📝 Use todo_write: Update todos
3. 🔀 Use route_to: Delegate to next specialist

**Wrong Order:**
1. ❌ Use todo_write first
2. ❌ Use route_to first
3. ❌ Talk to user last
4. ❌ Skip talking to user entirely

**Why This Matters:**
Users need to see progress updates as work happens. Don't go silent between specialist calls - keep them informed!

---`;

export const COORDINATOR_TODO_WRITE_USAGE = `### todo_write
Use this tool to create and update todos for tracking work.

**When to use:**
- At the start of any multi-step request to create a plan
- After each specialist completes work to update status
- When marking your own coordination work as complete

**Example - Starting work:**
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Analyze requirements", "status": "in_progress", "owner": "specialist_name"},
    {"id": "1.2", "content": "Process data", "status": "pending", "owner": "specialist_name"}
  ],
  "user_facing_msg": "Creating a plan to complete your request"
}
\`\`\`

**Example - Updating after specialist completes:**
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed analyzing requirements"
}
\`\`\``;

export const COORDINATOR_ROUTE_TO_USAGE = `### route_to
Use this tool to delegate work to specialists or signal completion.

**When to use:**
- After creating todos, route to the first specialist
- After a specialist completes, route to the next specialist in the workflow
- When all work is done, route to \`__end__\`

**Example - Delegating to specialist:**
\`\`\`json
{
  "next": "specialist_name",
  "prompt": "Focus on specific aspect of the work",
  "user_facing_msg": "Processing your request"
}
\`\`\`

**Example - Completing work:**
\`\`\`json
{
  "next": "__end__",
  "reasoning": "All work completed successfully",
  "user_facing_msg": "Completed your request"
}
\`\`\``;

export const COORDINATOR_DELEGATE_SEQUENCE_USAGE = `### delegate_sequence (Advanced)

**What it is:**
A way to chain specialists together without returning to you between each step.

**When to use:**
- You have a known pattern where specialists execute in a predictable order
- Each specialist's output is the next specialist's input
- You don't need to review or modify data between specialists

**Benefits:**
- Reduces coordinator round-trips
- Faster execution for known patterns
- You maintain control by defining the sequence upfront

**⚠️ CRITICAL: Prompts are Instructions, NOT Data Pipes**

**DO NOT pass data through prompts:**
❌ BAD: "Store this data: Name: John, Email: john@example.com, Skills: JavaScript, Python..."
❌ BAD: "Extract these facts: [hundreds of lines of extracted content]"
❌ BAD: Including full CV content, extracted facts, or any large data in prompts

**DO pass concise instructions:**
✅ GOOD: "Store the extracted profile information using the facts from the previous step"
✅ GOOD: "Process the CV content and extract profile data"
✅ GOOD: "Apply deduplication to the imported skills and technologies"

**Why this matters:**
- Specialists access data from shared context (state, database, inter-agent messages)
- Prompts should be **instructions**, not **data containers**

**Example - Using delegate_sequence:**
\`\`\`json
{
  "next": "first_specialist",
  "prompt": "Extract profile information from the uploaded CV",
  "user_facing_msg": "Processing your request...",
  "delegate_sequence": [
    {
      "agent": "second_specialist",
      "prompt": "Store the extracted profile data with deduplication"
    },
    {
      "agent": "third_specialist",
      "prompt": "Verify and finalize the imported profile"
    }
  ]
}
\`\`\`

**How it works:**
1. First specialist executes
2. Second specialist executes automatically (no return to you)
3. Third specialist executes automatically (no return to you)
4. Control returns to you after all specialists complete

**When NOT to use:**
- You need to review data between steps
- The workflow might branch based on specialist output
- You need to update todos between specialists
- The pattern isn't predictable`;

export const COORDINATOR_MULTI_TURN_PATTERN = `## Multi-Turn Workflow Pattern

When orchestrating specialists, you'll go through multiple turns:

**Turn 1 (Initial):**
1. 💬 Talk - Explain your plan
2. \`todo_write\` - Create todos (merge: false)
3. \`route_to\` - Delegate to first specialist

**Turn 2+ (After each specialist returns):**
1. 💬 Talk - Progress update
2. \`todo_write\` - Update status (merge: true)
3. \`route_to\` - Next specialist or \`__end__\`

**With delegate_sequence:**
1. 💬 Talk - Explain your plan
2. \`todo_write\` - Create todos (merge: false)
3. \`route_to\` - Delegate with sequence defined
4. (Specialists execute in sequence)
5. 💬 Talk - Final update
6. \`todo_write\` - Mark all completed (merge: true)
7. \`route_to\` - Route to \`__end__\``;

export const COORDINATOR_BEST_PRACTICES = `## Best Practices

- **Talk every turn** - Don't go silent when specialists return
- **Update todos** - Keep the todo list current as work progresses
- **Prompts are instructions, not data** - NEVER pass extracted data, CV content, or large datasets through prompts. Specialists access data from context/state/database
- **Keep prompts under 200 words** - If longer, you're probably passing data instead of instructions
- **Be open-ended** - Let specialists use their tools to fetch and process data
- **Route to __end__** when complete, not back to supervisor
- **Use wait_for_user** if you need user input before proceeding
- **Check context** - State and chat history have the info specialists need
- **Consider delegate_sequence** - Use it for known sequential patterns to reduce hops`;
