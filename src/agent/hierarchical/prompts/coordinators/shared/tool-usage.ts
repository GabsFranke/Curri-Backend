/**
 * Shared Coordinator Tool Usage
 *
 * Common tool usage patterns for all coordinators.
 */

export const COORDINATOR_TOOL_USAGE_HEADER = `⚠️ **CRITICAL: Talk Before Tools** ⚠️

You MUST talk to the user before using tools (at least once per workflow step).

**Preferred Pattern (Most Efficient):**
1. 💬 Talk to user: Provide update or explain next step
2. 📝 + 🔀 Call BOTH tools together: todo_write AND route_to in the SAME response

**Acceptable Alternative:**
1. 💬 Talk to user + 📝 todo_write
2. 🔀 route_to (without talking again)

**Wrong Patterns:**
1. ❌ Use todo_write first (before talking)
2. ❌ Use route_to first (before talking)
3. ❌ Talk to user last
4. ❌ Skip talking to user entirely
5. ❌ Talk + todo_write, then Talk AGAIN + route_to (causes duplicate messages!)

**Why This Matters:**
- Users need to see progress updates as work happens
- Talking twice in a row causes duplicate messages to appear

---

⚠️ **CRITICAL: Avoid Duplicate Messages** ⚠️

**Problem:** If you talk to the user in two consecutive turns, they see the same message twice.

**Wrong (Causes Duplicates):**
❌ Turn 1: "Your CV is ready!" + todo_write
❌ Turn 2: "Your CV is ready!" + route_to
Result: User sees "Your CV is ready!" TWICE

**Correct Option 1 (Preferred):**
✅ Turn 1: "Your CV is ready!" + todo_write + route_to
Result: User sees message ONCE

**Correct Option 2 (Acceptable):**
✅ Turn 1: "Your CV is ready!" + todo_write
✅ Turn 2: route_to (no message)
Result: User sees message ONCE

---`;

export const COORDINATOR_TODO_WRITE_USAGE = `### todo_write
Use this tool to create and update todos for tracking work.

**When to use:**
- At the start of any multi-step request to create a plan
- After each specialist completes work to update status
- When marking your own coordination work as complete

**The todos parameter:**
Each todo should represent a user-perceivable outcome. Write todo content following the delegation principles:
- Use plain, user-friendly language (no technical jargon)
- Focus on outcomes the user cares about
- Match the user's mental model of the task
- Keep granularity appropriate to the request

**The merge parameter:**
- Use false when creating new todos at the start of work
- Use true when updating existing todos after specialists complete work

**The user_facing_msg parameter:**
Brief message explaining what you're doing with the todos. Keep it conversational and friendly.

**Task Structure Rules:**

**For delegate_sequence (multiple specialists):**
- Create **separate todos** for each specialist in the sequence
- Each todo has a single owner (the specialist responsible)
- Mark ALL todos as completed when the sequence finishes
- Example: \`{"id": "1.1", "owner": "specialist_1"}\`, \`{"id": "1.2", "owner": "specialist_2"}\`, \`{"id": "1.3", "owner": "specialist_3"}\`

**For single specialist:**
- Create **one todo** for that specialist
- Example: \`{"id": "1.1", "owner": "specialist_name"}\`

**For conversational gathering followed by processing (profiling coordinator):**
- Create **one todo** for the interviewer initially
- After interviewer returns, create **separate todos** for each processing specialist
- Example Turn 1: \`{"id": "1.1", "owner": "profile_interviewer"}\`
- Example Turn 2: \`{"id": "1.2", "owner": "fact_extractor"}\`, \`{"id": "1.3", "owner": "profile_tailor"}\`, \`{"id": "1.4", "owner": "profile_curator"}\``;

export const COORDINATOR_ROUTE_TO_USAGE = `### route_to
Use this tool to delegate work to specialists or signal completion.

**When to use:**
- After creating todos, route to the first specialist
- After a specialist completes, route to the next specialist in the workflow
- When all work is done, route to \`__end__\`

**The prompt parameter:**
This is your delegation instruction to the specialist. Write it following the delegation principles:
- Specify WHAT action to take (extract, enhance, gather, store, analyze)
- Specify WHERE the data is or what the target is
- Keep it focused and concise (1-3 sentences)
- Let the specialist figure out HOW to do it

**The user_facing_msg parameter:**
This is what the user sees while the specialist works. Use plain, friendly language that describes what's happening from the user's perspective.`;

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
  "user_facing_msg": "Importing your CV data",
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

**Turn 1 (Initial) - Preferred:**
1. 💬 Talk - Explain your plan
2. 📝 + 🔀 Call BOTH tools together:
   - \`todo_write\` - Create todos (merge: false)
   - \`route_to\` - Delegate to first specialist

**Turn 1 (Initial) - Alternative:**
1. 💬 Talk - Explain your plan
2. 📝 \`todo_write\` - Create todos (merge: false)
3. 🔀 \`route_to\` - Delegate (without talking again)

**Turn 2+ (After each specialist returns) - Preferred:**
1. 💬 Talk - Progress update
2. 📝 + 🔀 Call BOTH tools together:
   - \`todo_write\` - Update status (merge: true)
   - \`route_to\` - Next specialist or \`__end__\`

**Turn 2+ (After each specialist returns) - Alternative:**
1. 💬 Talk - Progress update
2. 📝 \`todo_write\` - Update status (merge: true)
3. � \`lroute_to\` - Next specialist or \`__end__\` (without talking again)

**⚠️ KEY RULE:** Never talk to the user in two consecutive turns. Either call both tools together, or call route_to silently after todo_write.

**With delegate_sequence:**
1. 💬 Talk - Explain your plan
2. 📝 + 🔀 Call BOTH tools together:
   - \`todo_write\` - Create todos (merge: false)
   - \`route_to\` - Delegate with sequence defined
3. (Specialists execute in sequence)
4. 💬 Talk - Final update
5. 📝 + 🔀 Call BOTH tools together:
   - \`todo_write\` - Mark all completed (merge: true)
   - \`route_to\` - Route to \`__end__\``;

export const COORDINATOR_BEST_PRACTICES = `## Best Practices

Every delegation prompt should answer:
1. **WHAT** - What action needs to happen?
2. **WHERE** - Where is the data or what is the target?
3. **WHY** (optional) - What's the broader context or goal?

Let specialists figure out the HOW. They have the tools and expertise.

- **Talk every turn** - Don't go silent when specialists return
- **Update todos** - Keep the todo list current as work progresses
- **Route to __end__** when complete, not back to supervisor
- **Use wait_for_user** if you need user input before proceeding
- **Check context** - State and chat history have the info specialists need
- **Consider delegate_sequence** - Use it for known sequential patterns to reduce hops`;
