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

1. Create a design specification with modern styling choices
2. Implement the HTML structure and CSS styling

Let me start by planning the design..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for design and implementation
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Design and build Modern Professional template", "status": "in_progress", "owner": "design_director,template_engineer"}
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
1. 💬 Talk - "✓ Successfully created the 'Modern Professional' template! The template features a clean structure, minimalist colors, modern typography, and generous whitespace. Would you like to preview it or make adjustments?"
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed creating your template"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 2: Modifying Template Colors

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
1. \`todo_write\` - Create todo for color update
2. \`route_to\` - Delegate to \`template_engineer\` with specific color change instructions

**Turn 2 (After TemplateEngineer returns):**
1. 💬 Talk - "✓ Template colors updated! Changed from gray to professional blue throughout. How does it look?"
2. \`todo_write\` - Mark completed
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
"I'll give your CV a modern, tech-focused look. Let me analyze the current design and create a plan..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for modernization
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Modernize template design", "status": "in_progress", "owner": "design_director,template_engineer"}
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
1. 💬 Talk - "✓ Template modernized! Applied clean typography, fresh color palette, and contemporary layout. Take a look!"
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed modernizing your template"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 4: Applying a Specific Style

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
1. \`todo_write\` - Create todo for style application
2. \`route_to\` - Delegate to \`template_engineer\` to apply 'Executive Dark' style

**Turn 2 (After TemplateEngineer returns):**
1. 💬 Talk - "✓ Applied 'Executive Dark' style! Your CV now has a sophisticated dark theme with professional typography."
2. \`todo_write\` - Mark completed
3. \`route_to\` - Route to \`__end__\`
`;
