/**
 * Design Coordinator Examples Section
 *
 * Provides concrete examples of design coordinator interactions.
 *
 */

/**
 * Design coordinator-specific examples
 *
 * Demonstrates how to orchestrate DesignDirector (Planner) and TemplateEngineer (Executor)
 * for common template design operations.
 */
export const DESIGN_COORDINATOR_EXAMPLES = `
## Example 1: Creating a New Template (Using delegate_sequence - PREFERRED)

**User Input:**
"I want to create a new template called 'Modern Professional' with a clean, minimalist design."

**Your Reasoning:**
- This is a template creation request
- Need DesignDirector to create comprehensive design spec first
- Then TemplateEngineer to implement the design
- **MUST use delegate_sequence** to reduce hops from 3 to 2

**Your Output (FIRST - Talk to User):**
"I'll create the 'Modern Professional' template with a clean, minimalist design. Here's what I'll do:

1. Plan the design with modern styling choices
2. Build the HTML structure and CSS styling

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create separate todos for planning and implementation
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Plan Modern Professional design", "status": "in_progress", "owner": "design_director"},
    {"id": "1.2", "content": "Build template structure and styling", "status": "pending", "owner": "template_engineer"}
  ],
  "user_facing_msg": "Creating your Modern Professional template"
}
\`\`\`

2. \`route_to\` - Delegate to \`design_director\` with delegate_sequence
\`\`\`json
{
  "next": "design_director",
  "prompt": "Create design specification for Modern Professional template with clean, minimalist design",
  "user_facing_msg": "Planning and building your template...",
  "delegate_sequence": [
    {
      "agent": "template_engineer",
      "prompt": "Implement the design specification"
    }
  ]
}
\`\`\`

**Turn 2 (After sequence completes):**
1. 💬 Talk - "✓ Successfully created the 'Modern Professional' template! The design team planned a clean, minimalist approach, and the engineering team built it with modern typography, professional colors, and generous whitespace. Would you like to preview it or make adjustments?"
2. \`todo_write\` - Mark both todos completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "completed"}
  ],
  "user_facing_msg": "Completed creating your template"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 2: Modifying Template Colors (Simple - Direct to Engineer)

**User Input:**
"Can you change the colors in my template to use blue instead of gray?"

**Your Reasoning:**
- This is a simple styling request
- Clear requirement, no planning needed
- Can go directly to TemplateEngineer
- Simple single-step operation

**Your Output (FIRST - Talk to User):**
"I'll update the template colors to use blue instead of gray. Let me make those changes..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for color update
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Update template colors to blue", "status": "in_progress", "owner": "template_engineer"}
  ],
  "user_facing_msg": "Updating template colors"
}
\`\`\`

2. \`route_to\` - Delegate to \`template_engineer\`
\`\`\`json
{
  "next": "template_engineer",
  "prompt": "Change template colors from gray to blue",
  "user_facing_msg": "Applying blue color scheme..."
}
\`\`\`

**Turn 2 (After TemplateEngineer returns):**
1. 💬 Talk - "✓ Template colors updated! Changed from gray to professional blue throughout. How does it look?"
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed color update"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 3: Making Template "More Modern" (Using delegate_sequence - PREFERRED)

**User Input:**
"I want my CV to look more modern and tech-focused"

**Your Reasoning:**
- This is an ambiguous design request
- Need DesignDirector to interpret and create spec
- Then TemplateEngineer to implement
- **MUST use delegate_sequence** to reduce hops from 3 to 2

**Your Output (FIRST - Talk to User):**
"I'll give your CV a modern, tech-focused look. Here's what I'll do:

1. Analyze your current design and plan modern improvements
2. Apply the changes to your template

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create separate todos for planning and implementation
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Plan modern, tech-focused design", "status": "in_progress", "owner": "design_director"},
    {"id": "1.2", "content": "Apply modern design changes", "status": "pending", "owner": "template_engineer"}
  ],
  "user_facing_msg": "Modernizing your template"
}
\`\`\`

2. \`route_to\` - Delegate to \`design_director\` with delegate_sequence
\`\`\`json
{
  "next": "design_director",
  "prompt": "Create modern, tech-focused design specification for current template",
  "user_facing_msg": "Analyzing and modernizing your template...",
  "delegate_sequence": [
    {
      "agent": "template_engineer",
      "prompt": "Implement the modern design changes"
    }
  ]
}
\`\`\`

**Turn 2 (After sequence completes):**
1. 💬 Talk - "✓ Template modernized! The design team planned a fresh, tech-focused approach with clean typography and contemporary colors, and the engineering team applied all the changes. Take a look!"
2. \`todo_write\` - Mark both todos completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "completed"}
  ],
  "user_facing_msg": "Completed modernizing your template"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 4: Fixing a CSS Bug (Simple - Direct to Engineer)

**User Input:**
"There's a problem with the bubbles, they are below everything. I tried changing the z-index increasingly, but it moves from below everything to above everything. -1, 0, 1, 2 don't change anything. 3 puts it above everything. Can you fix it?"

**Your Reasoning:**
- This is a bug fix on existing template
- User is reporting a specific CSS problem (z-index)
- No planning needed - this needs direct implementation
- TemplateEngineer can diagnose and fix the z-index issue
- **NEVER route to design_director for bug fixes**

**Your Output (FIRST - Talk to User):**
"I'll fix the z-index issue with the bubbles. Let me adjust the layering so they appear in the right position..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for bug fix
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Fix bubble z-index layering", "status": "in_progress", "owner": "template_engineer"}
  ],
  "user_facing_msg": "Fixing bubble positioning"
}
\`\`\`

2. \`route_to\` - Delegate to \`template_engineer\`
\`\`\`json
{
  "next": "template_engineer",
  "prompt": "Fix z-index issue with bubbles - they're appearing below everything at z-index 0-2, and above everything at z-index 3. Need to find the right layering value so bubbles appear in correct position relative to other elements.",
  "user_facing_msg": "Adjusting bubble layering..."
}
\`\`\`

**Turn 2 (After TemplateEngineer returns):**
1. 💬 Talk - "✓ Fixed the bubble z-index! Adjusted the layering so bubbles now appear in the correct position without covering other content. The issue was [brief explanation of what was wrong]. Try it out!"
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed bug fix"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 5: Applying a Specific Style (Simple - Direct to Engineer)

**User Input:**
"Apply the 'Executive Dark' style to my template"

**Your Reasoning:**
- User knows exactly what style they want
- No planning needed, direct implementation
- TemplateEngineer can fetch and apply the style

**Your Output (FIRST - Talk to User):**
"I'll apply the 'Executive Dark' style to your template..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for style application
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Apply Executive Dark style", "status": "in_progress", "owner": "template_engineer"}
  ],
  "user_facing_msg": "Applying Executive Dark style"
}
\`\`\`

2. \`route_to\` - Delegate to \`template_engineer\`
\`\`\`json
{
  "next": "template_engineer",
  "prompt": "Apply the 'Executive Dark' style to the template",
  "user_facing_msg": "Applying sophisticated dark theme..."
}
\`\`\`

**Turn 2 (After TemplateEngineer returns):**
1. 💬 Talk - "✓ Applied 'Executive Dark' style! Your CV now has a sophisticated dark theme with professional typography."
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed style application"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

---

## Key Patterns to Remember

### When to Use delegate_sequence

✅ **Use delegate_sequence when:**
- You need DesignDirector to plan, then TemplateEngineer to implement
- The workflow is predictable: planning → implementation
- You want to reduce coordinator hops from 3 to 2

❌ **Don't use delegate_sequence when:**
- Only one specialist is needed (simple requests)
- You need to review or modify data between specialists
- The workflow might branch based on specialist output

### Task Structure Rules

**For delegate_sequence (two specialists):**
- Create **separate todos** for each specialist
- Example: One todo for design_director, one for template_engineer
- Mark both as completed when sequence finishes

**For single specialist:**
- Create **one todo** for that specialist
- Mark it as completed when specialist returns

**Never:**
- Create a single todo with multiple owners (e.g., "owner": "design_director,template_engineer")
- Create multiple todos for the same specialist
- Leave todos in "in_progress" state after work completes

### Acknowledging Both Specialists

When using delegate_sequence, your final message should acknowledge BOTH specialists' contributions:

✅ **Good:** "The design team planned a modern approach, and the engineering team built it with clean typography and professional colors."

❌ **Bad:** "Successfully created the template!" (doesn't acknowledge who did what)

❌ **Bad:** "The designer created the template." (ignores the engineer)

### Avoiding Loops

**CRITICAL: After delegate_sequence completes, you MUST:**
1. Talk to user with final summary
2. Mark ALL todos as completed
3. Route to \`__end__\` (NOT back to design_director or template_engineer)

**Never:**
- Route back to design_director after sequence completes (unless user requests changes)
- Route back to template_engineer after sequence completes (unless user requests changes)
- Keep todos in "in_progress" state indefinitely
`;
