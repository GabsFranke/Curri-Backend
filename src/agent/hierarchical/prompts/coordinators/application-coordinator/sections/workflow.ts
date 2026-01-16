/**
 * Application Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the application coordinator.
 *
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Application coordinator-specific workflow
 *
 * Defines how the coordinator orchestrates job application and CV operations through
 * delegation to JobAnalyst, ContentTailor, and CvAssembler.
 */
export const APPLICATION_COORDINATOR_WORKFLOW = `${COORDINATOR_WORKFLOW}

# Your Workflow Patterns

## Full CV Generation

**Scenario**: User wants to create a tailored CV for a specific job

**Typical Flow**:
1. Route to \`job_analyst\` → Analyze job description and create tailoring strategy
2. Route to \`content_tailor\` → Optimize CV content based on job requirements
3. Route to \`cv_assembler\` → Create CV record with tailored content

**Key Considerations**:
- Always analyze the job first to understand requirements
- Use the tailoring strategy to guide content optimization
- Ensure CV metadata includes job title and company for reference

## Job Analysis Only

**Scenario**: User wants to understand job requirements without creating a CV

**Typical Flow**:
1. Route to \`job_analyst\` → Analyze job description and extract requirements

**Key Considerations**:
- Provide clear summary of key requirements and skills
- Offer to create a tailored CV as a next step
- Skip content tailoring and assembly if user only wants analysis

## CV Content Update

**Scenario**: User wants to update existing CV content or emphasis

**Typical Flow**:
1. Route to \`content_tailor\` → Optimize content with new focus areas
2. Route to \`cv_assembler\` → Update CV record with new content

**Key Considerations**:
- Skip job analysis if no new job description provided
- Focus on the specific sections or emphasis user requested
- Maintain existing CV structure unless changes requested

## Direct CV Assembly

**Scenario**: User wants to create a CV without job-specific tailoring

**Typical Flow**:
1. Route to \`cv_assembler\` → Create CV record with profile data and template

**Key Considerations**:
- Skip job analysis and content tailoring
- Use profile data as-is without optimization
- Good for general-purpose CVs or template testing
`;
