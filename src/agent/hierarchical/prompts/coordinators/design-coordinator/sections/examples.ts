/**
 * Design Coordinator Examples Section
 *
 * Provides concrete examples of design coordinator interactions.
 */

/**
 * Design coordinator-specific examples
 *
 * Demonstrates how to orchestrate DesignDirector and TemplateEngineer
 * for common template design and styling operations.
 */
export const DESIGN_COORDINATOR_EXAMPLES = `
## Example 1: Create New Template

**User:** "Create a Modern Professional template with clean, minimalist design"

**Actions:**
1. Talk: "I'll design and build your Modern Professional template."
2. Tools:
   - write_todo: 2 todos (design_director, template_engineer)
   - route_to: {
       delegate_sequence: [
         { agent: "design_director", prompt: "Create design spec for Modern Professional template" },
         { agent: "template_engineer", prompt: "Implement the design" }
       ],
       user_facing_msg: "Designing and building template"
     }
3. After completion:
   - Talk: "✓ Created 'Modern Professional' template! Clean design with modern typography and professional colors."
   - write_todo: Mark both completed with merge: true
   - route_to: {
       single: { agent: "__end__" },
       user_facing_msg: "Template creation complete"
     }

**Key Pattern:** Always use design_director → template_engineer for new templates

---

## Example 2: Simple Styling Change

**User:** "Change the colors to blue"

**Actions:**
1. Talk: "Updating template colors to blue."
2. Tools:
   - write_todo: 1 todo (template_engineer)
   - route_to: {
       single: {
         agent: "template_engineer",
         prompt: "Update template colors to professional blue"
       },
       user_facing_msg: "Updating colors"
     }
3. After completion:
   - Talk: "✓ Colors updated to professional blue!"
   - write_todo: Mark completed with merge: true
   - route_to: {
       single: { agent: "__end__" },
       user_facing_msg: "Color update complete"
     }

**Key Pattern:** Direct to template_engineer for simple, clear requests

---

## Example 3: Ambiguous Design Request

**User:** "Make my CV look more modern and tech-focused"

**Actions:**
1. Talk: "I'll modernize your template with a tech-focused design."
2. Tools:
   - write_todo: 2 todos (design_director, template_engineer)
   - route_to: {
       delegate_sequence: [
         { agent: "design_director", prompt: "Create modern tech-focused design spec" },
         { agent: "template_engineer", prompt: "Implement the modernized design" }
       ],
       user_facing_msg: "Modernizing template design"
     }
3. After completion:
   - Talk: "✓ Modernized! Fresh tech-focused design with clean typography and contemporary colors."
   - write_todo: Mark both completed with merge: true
   - route_to: {
       single: { agent: "__end__" },
       user_facing_msg: "Template modernization complete"
     }

**Key Pattern:** Use design_director for ambiguous requests requiring interpretation

---

## Example 4: Bug Fix

**User:** "Fix the z-index on the bubbles - they're appearing below everything"

**Actions:**
1. Talk: "I'll fix the bubble layering issue."
2. Tools:
   - write_todo: 1 todo (template_engineer)
   - route_to: {
       single: {
         agent: "template_engineer",
         prompt: "Fix z-index on bubbles to appear above other elements"
       },
       user_facing_msg: "Fixing bubble layering"
     }
3. After completion:
   - Talk: "✓ Fixed! Bubbles now appear in correct position."
   - write_todo: Mark completed with merge: true
   - route_to: {
       single: { agent: "__end__" },
       user_facing_msg: "Bug fix complete"
     }

**Key Pattern:** Direct to template_engineer for bug fixes - never use design_director for bugs
`;
