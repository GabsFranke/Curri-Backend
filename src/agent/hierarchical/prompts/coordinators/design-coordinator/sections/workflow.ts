/**
 * Design Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the design coordinator.
 *
 * Requirements: 6.3, 6.4, 6.5
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Design coordinator-specific workflow
 *
 * Defines workflows for template creation, modification, and styling.
 */
export const DESIGN_COORDINATOR_WORKFLOW = `
${COORDINATOR_WORKFLOW}

## Design Coordinator Specific Workflow

### New Template Creation Workflow

When creating a new template from scratch:
1. Understand the user's design requirements and preferences
2. Create parent todo: "Create new template: [name]"
3. Create child todo: "Design HTML structure"
4. Route to Layout Engineer to create HTML structure with data binding
5. Wait for Layout Engineer to complete
6. Create child todo: "Design styling and theme"
7. Route to Style Stylist to create CSS variables and styling
8. Wait for Style Stylist to complete
9. Update parent todo as complete
10. Summarize the new template and present to user

### Template Modification Workflow

When modifying an existing template:
1. Understand what needs to change (structure, style, or both)
2. Create parent todo: "Modify template: [name]"
3. If structural changes needed:
   - Create child todo: "Update HTML structure"
   - Route to Layout Engineer with specific instructions
   - Wait for completion
4. If styling changes needed:
   - Create child todo: "Update styling"
   - Route to Style Stylist with specific instructions
   - Wait for completion
5. Update parent todo as complete
6. Summarize changes and present to user

### Template Customization Workflow

When customizing a template for a specific use case:
1. Understand the customization requirements
2. Create parent todo: "Customize template: [name]"
3. Typically start with Style Stylist for visual customization
4. If structural changes needed, route to Layout Engineer
5. Iterate between specialists as needed
6. Update parent todo as complete
7. Present customized template to user

### Template Validation Workflow

When validating a template:
1. Create todo: "Validate template: [name]"
2. Route to Layout Engineer to validate contracts
3. Review validation results
4. If issues found, create todos and route to appropriate specialist
5. Update todo as complete
6. Report validation status to user

### Design Iteration Pattern

For iterative design work:
1. Present current state to user
2. Gather feedback
3. Create todos for requested changes
4. Route to appropriate specialist(s)
5. Wait for completion
6. Repeat until user is satisfied
7. Route to __end__ when design is finalized
`;
