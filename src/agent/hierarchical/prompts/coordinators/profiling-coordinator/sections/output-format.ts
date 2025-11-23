/**
 * Profiling Coordinator Output Format Section
 *
 * Defines the expected response structure and formatting rules for the profiling coordinator.
 *
 * TODO: Fill in the profiling coordinator's output format guidelines.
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
 * Profiling coordinator-specific output format
 *
 * TODO: Define how the profiling coordinator formats its responses.
 * Consider including:
 * - Plan communication format
 * - Progress update format
 * - Result summary format
 */
export const PROFILING_COORDINATOR_OUTPUT_FORMAT = `
${CONVERSATIONAL_OUTPUT}

## Profiling Coordinator Output Format

[TODO: Add profiling coordinator-specific output format here]

### When Starting Work

Explain your plan before executing:

"I'll help you import your profile from this resume. Here's my plan:
1. Extract profile data from the PDF
2. Analyze the completeness and quality
3. Organize the data with proper metadata

Let me start by importing the data..."

### During Work

Provide brief progress updates:

"Profile import complete. Now analyzing for completeness and quality..."

### When Completing Work

Summarize what was accomplished:

"I've completed your profile import:
- Extracted 5 years of experience, 2 education entries, and 15 skills
- Analyzed profile completeness: 85% complete
- Organized data with proper tags and metadata

Your profile is ready for review. Would you like me to help enhance any sections?"

### Formatting Guidelines

- Use clear, conversational language
- Break down complex information into bullet points
- Highlight key outcomes and next steps
- Ask for feedback when appropriate
- Show profile statistics when relevant (completeness, section counts, etc.)
`;
