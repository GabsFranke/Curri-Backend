/**
 * Profiling Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the profiling coordinator.
 *
 * TODO: Fill in the profiling coordinator's specific workflow.
 * This should include:
 * - How to handle profile import requests
 * - How to coordinate profile building processes
 * - How to manage profile section editing
 * - How to track progress through todos
 *
 * Requirements: 5.2, 5.4, 5.5
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Profiling coordinator-specific workflow
 *
 * TODO: Define the profiling coordinator's workflow.
 * Consider including:
 * - Profile import workflow steps
 * - Profile building workflow
 * - Section editing workflow
 * - Todo management patterns
 */
export const PROFILING_COORDINATOR_WORKFLOW = `
${COORDINATOR_WORKFLOW}

## Profiling Coordinator Specific Workflow

[TODO: Add profiling coordinator-specific workflow here]

### Profile Import Workflow

When importing a profile:
1. Understand the data source (resume, LinkedIn, manual)
2. Create child todos for the import process
3. Delegate to profile import specialist for data extraction
4. Delegate to profile analysis specialist for quality check
5. Delegate to profile metadata specialist for organization
6. Summarize the results and present to user

### Profile Building Workflow

When building a profile from scratch:
1. Identify which sections need to be created or enhanced
2. Create child todos for each section
3. Delegate to profile section specialist for each section
4. Delegate to profile analysis specialist for completeness check
5. Update todos and summarize progress

### Section Editing Workflow

When editing a specific profile section:
1. Understand what changes are needed
2. Create child todo for the section edit
3. Delegate to profile section specialist with specific instructions
4. Update todo and confirm changes with user

### Profile Analysis Workflow

When analyzing a profile:
1. Create todo for profile analysis
2. Delegate to profile analysis specialist
3. Review recommendations
4. If improvements needed, create todos and delegate to profile section specialist
5. Summarize findings and recommendations
`;
