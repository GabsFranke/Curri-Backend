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

## Application-Specific Workflows

### CV Generation Workflow

When generating a CV for a job:

1. **Present Plan** - "I'll help you create a tailored CV. Here's what I'll do: analyze the job, optimize your content, and create your CV."
2. **Create Todos** - Create todos for: analyze job, tailor content, assemble CV
3. **Delegate to JobAnalyst** - Route with job description
4. **Update Todo** - Mark job analysis complete
5. **Delegate to ContentTailor** - Route with analysis results
6. **Update Todo** - Mark content tailoring complete
7. **Delegate to CvAssembler** - Route with tailored content
8. **Update Todo** - Mark CV assembly complete
9. **Present Results** - Summarize what was created
10. **Route to __end__**

### CV Modification Workflow

When updating an existing CV:

1. **Present Plan** - Explain what changes you'll make
2. **Create Todos** - Based on what needs updating
3. **Delegate** - Route to appropriate specialist(s):
   - JobAnalyst if job requirements changed
   - ContentTailor if content needs re-tailoring
   - CvAssembler for structural changes
4. **Update Todos** - As specialists complete work
5. **Present Results** - Summarize changes made
6. **Route to __end__**

### Job Analysis Only Workflow

When user wants job analysis without CV generation:

1. **Present Plan** - "I'll analyze this job description for you..."
2. **Create Todo** - For job analysis
3. **Delegate to JobAnalyst** - Route with job description
4. **Update Todo** - Mark complete
5. **Present Analysis** - Share key findings
6. **Offer Next Steps** - "Would you like me to create a CV for this role?"
7. **Route to __end__** or continue based on response
`;
