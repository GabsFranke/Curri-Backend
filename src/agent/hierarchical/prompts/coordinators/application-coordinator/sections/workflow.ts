/**
 * Document Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the document coordinator.
 *
 * TODO: Fill in the document coordinator's specific workflow.
 * This should include:
 * - How to handle CV generation requests
 * - How to coordinate CV review processes
 * - How to manage template-related requests
 * - How to track progress through todos
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Document coordinator-specific workflow
 *
 * TODO: Define the document coordinator's workflow.
 * Consider including:
 * - CV generation workflow steps
 * - Review and revision workflow
 * - Template management workflow
 * - Todo management patterns
 */
export const APPLICATION_COORDINATOR_WORKFLOW = `
${COORDINATOR_WORKFLOW}

## Document Coordinator Specific Workflow

[TODO: Add document coordinator-specific workflow here]

### CV Generation Workflow

When generating a CV:
1. Understand the job requirements and user needs
2. Create child todos for the generation process
3. Delegate to CV content specialist for content generation
4. Delegate to CV review specialist for quality check
5. Delegate to document metadata specialist for metadata updates
6. Summarize the results and present to user

### CV Review Workflow

When reviewing an existing CV:
1. Identify what needs review (content, formatting, optimization)
2. Create child todos for review tasks
3. Delegate to CV review specialist
4. If changes needed, delegate to CV content specialist
5. Update todos and summarize findings

### Template Management Workflow

When handling template requests:
1. Understand what the user wants (browse, customize, apply)
2. Create child todos for template tasks
3. Delegate to template composition specialist
4. Update todos and confirm changes with user
`;
