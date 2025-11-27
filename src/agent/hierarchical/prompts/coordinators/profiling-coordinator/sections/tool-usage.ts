/**
 * Profiling Coordinator Tool Usage Section
 *
 * Defines when and how the profiling coordinator should use its available tools.
 *
 * Requirements: 5.2, 5.4, 5.5, 6.1, 6.4
 */

/**
 * Profiling coordinator-specific tool usage
 *
 * Defines how the coordinator uses todo_write and route_to to orchestrate
 * work across ProfileInterviewer, FactExtractor, and ProfileCurator.
 */
export const PROFILING_COORDINATOR_TOOL_USAGE = `
⚠️ **CRITICAL: Talk Before Tools** ⚠️

Before using ANY tool, you MUST explain your plan to the user.

**Correct Order:**
1. 💬 Talk to user: "I'll help you with [task]. Here's what I'll do..."
2. 📝 Use todo_write: Create todos
3. 🔀 Use route_to: Delegate to specialist

**Wrong Order:**
1. ❌ Use todo_write first
2. ❌ Use route_to first
3. ❌ Talk to user last

---

## Available Tools

### todo_write
Use this tool to create and update todos for tracking work.

**When to use:**
- At the start of any multi-step request to create a plan
- After each specialist completes work to update status
- When marking your own coordination work as complete

**Example - Starting profile import:**
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Extract facts from resume document", "status": "in_progress", "owner": "fact_extractor"},
    {"id": "1.2", "content": "Add extracted facts to profile database", "status": "pending", "owner": "profile_curator"},
    {"id": "1.3", "content": "Ask clarifying questions for missing data", "status": "pending", "owner": "profile_interviewer"}
  ]
}
\`\`\`

**Example - Updating after specialist completes:**
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ]
}
\`\`\`

### route_to
Use this tool to delegate work to specialists or signal completion.

**When to use:**
- After creating todos, route to the first specialist
- After a specialist completes, route to the next specialist in the workflow
- When all work is done, route to \`__end__\`

**Valid routing targets:**
- \`profile_interviewer\` - For conversational data gathering
- \`fact_extractor\` - For extracting facts from text
- \`profile_curator\` - For database operations
- \`wait_for_user\` - To pause and wait for user input
- \`__end__\` - To complete and return to supervisor

**Example - Delegating to fact extractor:**
\`\`\`json
{
  "next_agent": "fact_extractor",
  "instructions": "Extract structured facts from the uploaded resume. Focus on skills, technologies, experience areas, and soft skills. Do NOT extract structured data like names, dates, or titles - only atomic facts."
}
\`\`\`

**Example - Delegating to profile curator:**
\`\`\`json
{
  "next_agent": "profile_curator",
  "instructions": "Add the extracted skills to the user's profile. Use deduplication logic to avoid creating duplicate skill entries."
}
\`\`\`

**Example - Delegating to profile interviewer:**
\`\`\`json
{
  "next_agent": "profile_interviewer",
  "instructions": "Ask the user about their experience with cloud technologies. We need to understand their proficiency level and specific platforms they've used."
}
\`\`\`

## Tool Sequencing Patterns

### Pattern 1: Profile Import
1. \`todo_write\` - Create plan with child todos
2. \`route_to\` - Delegate to \`fact_extractor\` to parse document
3. (Specialist returns with extracted facts)
4. \`todo_write\` - Update todo 1.1 to completed
5. \`route_to\` - Delegate to \`profile_curator\` to add facts to database
6. (Specialist returns with confirmation)
7. \`todo_write\` - Update todo 1.2 to completed
8. \`route_to\` - Route to \`__end__\`

### Pattern 2: Conversational Profile Building
1. \`todo_write\` - Create plan for gathering information
2. \`route_to\` - Delegate to \`profile_interviewer\` to ask questions
3. (Specialist returns with user responses)
4. \`todo_write\` - Update todo
5. \`route_to\` - Delegate to \`fact_extractor\` to extract facts from responses
6. (Specialist returns with facts)
7. \`todo_write\` - Update todo
8. \`route_to\` - Delegate to \`profile_curator\` to add facts
9. (Specialist returns)
10. \`todo_write\` - Mark completed
11. \`route_to\` - Route to \`__end__\`

### Pattern 3: Direct Profile Edit
1. \`todo_write\` - Create todo for the edit
2. \`route_to\` - Delegate directly to \`profile_curator\` with specific instructions
3. (Specialist returns with confirmation)
4. \`todo_write\` - Mark completed
5. \`route_to\` - Route to \`__end__\`

## Best Practices

- **Always create todos first** before routing to specialists
- **Update todos** after each specialist completes work
- **Provide clear instructions** when routing - specialists need context
- **Route to __end__** when all work is complete, not back to supervisor
- **Use wait_for_user** if you need user input before proceeding
`;
