/**
 * Application Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the application coordinator.
 *
 * Requirements: 6.2, 11.2
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Application coordinator-specific workflow
 *
 * Defines the workflow for orchestrating job application and CV operations.
 */
export const APPLICATION_COORDINATOR_WORKFLOW = `
${COORDINATOR_WORKFLOW}

## Application Coordinator Specific Workflow

### CV Generation for Job Application Workflow

When generating a CV for a specific job:

1. **Analyze the Job** (JobAnalyst)
   - Create a todo for job analysis
   - Route to JobAnalyst with the job description
   - JobAnalyst extracts requirements, keywords, and creates tailoring strategy
   - Update todo when complete

2. **Tailor the Content** (ContentTailor)
   - Create a todo for content tailoring
   - Route to ContentTailor with the tailoring strategy
   - ContentTailor rewrites CV content to match job requirements
   - Update todo when complete

3. **Assemble the CV** (CvAssembler)
   - Create a todo for CV assembly
   - Route to CvAssembler to create the CV record
   - CvAssembler creates CV, links template, organizes sections
   - Update todo when complete

4. **Finalize and Present**
   - Summarize what was accomplished
   - Present the CV to the user
   - Route to __end__

### CV Update Workflow

When updating an existing CV:

1. **Understand the Changes**
   - Identify what needs to be updated (content, structure, metadata)
   - Determine which specialist(s) are needed

2. **Delegate to Appropriate Specialist(s)**
   - If content needs tailoring: route to ContentTailor
   - If CV structure needs changes: route to CvAssembler
   - If job requirements changed: route to JobAnalyst first

3. **Coordinate Updates**
   - Track progress through todos
   - Ensure changes are applied correctly
   - Summarize updates to user

### Job Analysis Only Workflow

When user wants to analyze a job without generating a CV:

1. **Analyze the Job**
   - Create a todo for job analysis
   - Route to JobAnalyst with the job description
   - Update todo when complete

2. **Present Analysis**
   - Summarize the job requirements and tailoring strategy
   - Offer to generate a CV if user wants
   - Route to __end__ or continue based on user response

### General Workflow Principles

- **Always create todos** before delegating to specialists
- **Update todos** after each specialist completes work
- **Route to one specialist at a time** - wait for completion before routing to next
- **Synthesize results** from specialists before presenting to user
- **Use wait_for_user** when you need user input or confirmation
- **Route to __end__** when all work is complete
`;
