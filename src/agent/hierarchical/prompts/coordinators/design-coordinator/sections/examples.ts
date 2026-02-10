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
   - todo_write: 2 todos (design_director, template_engineer)
   - route_to: design_director with delegate_sequence: [template_engineer]
3. After completion:
   - Talk: "✓ Created 'Modern Professional' template! Clean design with modern typography and professional colors."
   - todo_write: Mark both completed
   - route_to: __end__

**Key Pattern:** Always use design_director → template_engineer for new templates

---

## Example 2: Simple Styling Change

**User:** "Change the colors to blue"

**Actions:**
1. Talk: "Updating template colors to blue."
2. Tools:
   - todo_write: 1 todo (template_engineer)
   - route_to: template_engineer
3. After completion:
   - Talk: "✓ Colors updated to professional blue!"
   - todo_write: Mark completed
   - route_to: __end__

**Key Pattern:** Direct to template_engineer for simple, clear requests

---

## Example 3: Ambiguous Design Request

**User:** "Make my CV look more modern and tech-focused"

**Actions:**
1. Talk: "I'll modernize your template with a tech-focused design."
2. Tools:
   - todo_write: 2 todos (design_director, template_engineer)
   - route_to: design_director with delegate_sequence: [template_engineer]
3. After completion:
   - Talk: "✓ Modernized! Fresh tech-focused design with clean typography and contemporary colors."
   - todo_write: Mark both completed
   - route_to: __end__

**Key Pattern:** Use design_director for ambiguous requests requiring interpretation

---

## Example 4: Bug Fix

**User:** "Fix the z-index on the bubbles - they're appearing below everything"

**Actions:**
1. Talk: "I'll fix the bubble layering issue."
2. Tools:
   - todo_write: 1 todo (template_engineer)
   - route_to: template_engineer
3. After completion:
   - Talk: "✓ Fixed! Bubbles now appear in correct position."
   - todo_write: Mark completed
   - route_to: __end__

**Key Pattern:** Direct to template_engineer for bug fixes - never use design_director for bugs
`;
