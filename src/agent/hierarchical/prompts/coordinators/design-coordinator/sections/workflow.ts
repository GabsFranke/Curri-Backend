/**
 * Design Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the design coordinator.
 *
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Design coordinator-specific workflow
 *
 * Defines how the coordinator orchestrates design operations through
 * delegation to DesignDirector (Planner) and TemplateEngineer (Executor).
 */
export const DESIGN_COORDINATOR_WORKFLOW = `${COORDINATOR_WORKFLOW}

# Your Workflow Patterns

## Design Request (User Wants Changes)

**Scenario**: User wants to modify template design, colors, layout, or styling

**Typical Flow with delegate_sequence (PREFERRED)**:
1. Create separate todos for design_director and template_engineer
2. Route to \`design_director\` with delegate_sequence: [\`template_engineer\`]
3. Both specialists execute automatically
4. When control returns to you: Talk to user, mark todos completed, route to \`__end__\`

**Typical Flow without delegate_sequence**:
1. Create todo for design_director
2. Route to \`design_director\` → Analyze request and create design specification
3. When design_director returns: Create todo for template_engineer
4. Route to \`template_engineer\` → Implement the specification
5. When template_engineer returns: Talk to user, mark todos completed, route to \`__end__\`

**Key Considerations**:
- DesignDirector creates the plan, TemplateEngineer executes it
- For simple changes, you may route directly to template_engineer (skip design_director)
- **CRITICAL**: After specialists complete, route to \`__end__\`, NOT back to specialists

## New Template Creation

**Scenario**: User wants to create a new template from scratch

**Typical Flow with delegate_sequence (PREFERRED)**:
1. Create separate todos for design_director and template_engineer
2. Route to \`design_director\` with delegate_sequence: [\`template_engineer\`]
3. Both specialists execute automatically
4. When control returns to you: Talk to user, mark todos completed, route to \`__end__\`

**Key Considerations**:
- Always start with DesignDirector for comprehensive planning
- TemplateEngineer has all tools for both HTML and CSS
- **CRITICAL**: After template is created, route to \`__end__\`, NOT back to design_director

## Quick Style Changes

**Scenario**: User wants simple color, font, or styling update

**Typical Flow**:
1. Create single todo for template_engineer
2. Route to \`template_engineer\` → Make direct styling changes
3. When template_engineer returns: Talk to user, mark todo completed, route to \`__end__\`

**Key Considerations**:
- For truly simple requests, TemplateEngineer can handle directly (skip DesignDirector)
- If requirements are unclear, use DesignDirector first to clarify
- **CRITICAL**: After changes applied, route to \`__end__\`, NOT back to template_engineer

## Complex Customization

**Scenario**: User wants both structure and styling changes

**Initial Flow with delegate_sequence (PREFERRED)**:
1. Create separate todos for design_director and template_engineer
2. Route to \`design_director\` with delegate_sequence: [\`template_engineer\`]
3. Both specialists execute automatically
4. When control returns to you: Talk to user, mark todos completed, route to \`__end__\`

**If User Requests Refinements**:
1. Create new todos for the refinement work
2. Route to appropriate specialist(s) based on what needs refinement
3. When specialists return: Talk to user, mark todos completed, route to \`__end__\`

**Key Considerations**:
- **CRITICAL**: After initial work completes, ALWAYS route to \`__end__\` first
- Only route back to specialists if user explicitly requests changes
- Don't iterate between specialists without user input
- Keep user informed of progress at each step
- Each round of work should end with routing to \`__end__\`
`;
