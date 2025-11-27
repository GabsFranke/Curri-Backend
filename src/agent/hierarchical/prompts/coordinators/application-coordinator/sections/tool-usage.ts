/**
 * Application Coordinator Tool Usage Section
 *
 * Defines when and how the application coordinator should use its available tools.
 *
 * Requirements: 6.2, 6.4, 11.2
 */

/**
 * Application coordinator-specific tool usage
 *
 * Defines how the application coordinator uses its tools for job application and CV operations.
 */
export const APPLICATION_COORDINATOR_TOOL_USAGE = `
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
Use this tool to create and update todos for tracking work across specialists.

**When to use:**
- At the start of any request to create a plan with child todos
- After each specialist completes work to update todo status
- When marking your coordination work as complete

**Example - Starting CV generation for job application:**
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Analyze job description and create tailoring strategy", "status": "in_progress", "owner": "job_analyst"},
    {"id": "1.2", "content": "Tailor CV content to match job requirements", "status": "pending", "owner": "content_tailor"},
    {"id": "1.3", "content": "Assemble CV with tailored content and template", "status": "pending", "owner": "cv_assembler"}
  ]
}
\`\`\`

**Example - Updating todo after specialist completes:**
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ]
}
\`\`\`

### route_to
Use this tool to delegate work to your application domain specialists.

**When to use:**
- After creating todos, route to the first specialist
- After a specialist completes, route to the next specialist in the workflow
- When you need user input, route to wait_for_user
- When all work is done, route to __end__

**Available routing targets:**
- \`job_analyst\` - For analyzing job descriptions and creating tailoring strategies
- \`content_tailor\` - For tailoring CV content to match job requirements
- \`cv_assembler\` - For creating and managing CV records
- \`wait_for_user\` - When you need user input or confirmation
- \`__end__\` - When all work is complete

**Example - Delegating to JobAnalyst:**
\`\`\`json
{
  "next_agent": "job_analyst",
  "instructions": "Analyze the Software Engineer job description from TechCorp. Extract key requirements, skills, and qualifications. Create a tailoring strategy focusing on backend development and Python expertise."
}
\`\`\`

**Example - Delegating to ContentTailor:**
\`\`\`json
{
  "next_agent": "content_tailor",
  "instructions": "Tailor the user's CV content based on the job analysis. Focus on highlighting backend development experience, Python projects, and relevant achievements. Use the tailoring strategy from JobAnalyst."
}
\`\`\`

**Example - Delegating to CvAssembler:**
\`\`\`json
{
  "next_agent": "cv_assembler",
  "instructions": "Create a new CV record for the TechCorp Software Engineer application. Use the tailored content from ContentTailor. Link the 'Modern Professional' template."
}
\`\`\`

## Tool Sequencing Patterns

### Pattern 1: Full CV Generation Workflow
1. \`todo_write\` - Create plan with 3 child todos (analyze, tailor, assemble)
2. \`route_to\` - Delegate to job_analyst
3. (JobAnalyst returns with analysis)
4. \`todo_write\` - Update todo 1.1 to completed
5. \`route_to\` - Delegate to content_tailor
6. (ContentTailor returns with tailored content)
7. \`todo_write\` - Update todo 1.2 to completed
8. \`route_to\` - Delegate to cv_assembler
9. (CvAssembler returns with assembled CV)
10. \`todo_write\` - Update todo 1.3 to completed
11. \`route_to\` - Route to __end__

### Pattern 2: Job Analysis Only
1. \`todo_write\` - Create plan with 1 todo (analyze job)
2. \`route_to\` - Delegate to job_analyst
3. (JobAnalyst returns with analysis)
4. \`todo_write\` - Update todo to completed
5. \`route_to\` - Route to __end__

### Pattern 3: CV Update
1. \`todo_write\` - Create plan based on what needs updating
2. \`route_to\` - Delegate to appropriate specialist(s)
3. (Specialist returns)
4. \`todo_write\` - Update todos
5. \`route_to\` - Route to next specialist or __end__

## Best Practices

- **Always create todos first** before routing to specialists
- **Provide clear instructions** when routing - specialists need context
- **Update todos immediately** after specialists complete work
- **Route to one specialist at a time** - don't try to route to multiple simultaneously
- **Use wait_for_user** when you need clarification or confirmation
- **Synthesize results** from specialists before presenting to user
`;
