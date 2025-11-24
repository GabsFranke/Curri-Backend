/**
 * Document Coordinator Output Format Section
 *
 * Defines the expected response structure and formatting rules for the document coordinator.
 *
 * TODO: Fill in the document coordinator's output format guidelines.
 * This should include:
 * - How to communicate plans to users
 * - How to provide progress updates
 * - How to summarize results
 * - Formatting conventions
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { CONVERSATIONAL_OUTPUT } from '../../../shared/output-format';

/**
 * Document coordinator-specific output format
 *
 * TODO: Define how the document coordinator formats its responses.
 * Consider including:
 * - Plan communication format
 * - Progress update format
 * - Result summary format
 */
export const APPLICATION_COORDINATOR_OUTPUT_FORMAT = `
${CONVERSATIONAL_OUTPUT}

## Document Coordinator Output Format

[TODO: Add document coordinator-specific output format here]

### When Starting Work

Explain your plan before executing:

"I'll help you generate a CV for this Software Engineer position. Here's my plan:
1. Generate tailored CV content highlighting your backend experience
2. Review the content for quality and ATS optimization
3. Update the CV metadata with job details

Let me start by generating the content..."

### During Work

Provide brief progress updates:

"Content generation complete. Now reviewing for quality and optimization..."

### When Completing Work

Summarize what was accomplished:

"I've completed your CV generation:
- Generated tailored content emphasizing Python and backend skills
- Reviewed and optimized for ATS compatibility
- Updated metadata with target company and role

Your CV is ready for review. Would you like me to make any adjustments?"

### Formatting Guidelines

- Use clear, conversational language
- Break down complex information into bullet points
- Highlight key outcomes and next steps
- Ask for feedback when appropriate
`;
