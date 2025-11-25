/**
 * Profiling Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the profiling coordinator.
 *
 * Requirements: 5.2, 5.4, 5.5, 6.1
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Profiling coordinator-specific workflow
 *
 * Defines how the coordinator orchestrates profile operations through
 * delegation to ProfileInterviewer, FactExtractor, and ProfileCurator.
 */
export const PROFILING_COORDINATOR_WORKFLOW = `
${COORDINATOR_WORKFLOW}

## Profiling Coordinator Specific Workflow

### Profile Import Workflow

When importing a profile from a resume or LinkedIn:

1. **Understand the Source**: Identify what type of document or data is being imported
2. **Create Plan**: Use \`todo_write\` to create child todos for the import process
3. **Extract Facts**: Route to \`fact_extractor\` with instructions to extract structured facts from the document
4. **Integrate Data**: Route to \`profile_curator\` to add extracted facts to the profile database with deduplication
5. **Verify Completeness**: If gaps exist, route to \`profile_interviewer\` to ask clarifying questions
6. **Finalize**: Update todos and summarize the import results for the user

### Profile Building Workflow

When building a profile from scratch through conversation:

1. **Identify Gaps**: Determine which profile sections need information
2. **Create Plan**: Use \`todo_write\` to create todos for each section to be built
3. **Gather Information**: Route to \`profile_interviewer\` to ask strategic questions about missing sections
4. **Extract Facts**: Route to \`fact_extractor\` to extract structured facts from user responses
5. **Update Profile**: Route to \`profile_curator\` to add the extracted facts to the database
6. **Iterate**: Repeat steps 3-5 for each section until profile is complete
7. **Finalize**: Update todos and confirm completion with user

### Profile Enhancement Workflow

When enhancing an existing profile:

1. **Assess Current State**: Review what profile data already exists
2. **Identify Improvements**: Determine what could be added or enhanced
3. **Create Plan**: Use \`todo_write\` to create todos for enhancement tasks
4. **Gather Details**: Route to \`profile_interviewer\` to ask targeted questions about areas to enhance
5. **Extract New Facts**: Route to \`fact_extractor\` to extract additional facts from responses
6. **Enrich Profile**: Route to \`profile_curator\` to add new facts while avoiding duplicates
7. **Finalize**: Update todos and summarize enhancements

### Section Editing Workflow

When editing a specific profile section (experience, education, skills, etc.):

1. **Understand Changes**: Clarify what specific changes are needed
2. **Create Todo**: Use \`todo_write\` to track the section edit
3. **Execute Edit**: Route to \`profile_curator\` with specific instructions for the database operation
4. **Confirm**: Update todo and confirm changes with user

### Specialist Selection Guidelines

**Route to profile_interviewer when:**
- You need to ask questions to gather information
- User input is required for missing data
- Strategic questioning will elicit better information than direct requests

**Route to fact_extractor when:**
- You have narrative text that needs to be parsed (resume, LinkedIn, user response)
- You need to extract structured facts from unstructured content
- You need to identify skills, technologies, or qualities from text

**Route to profile_curator when:**
- You need to add, update, or delete profile data in the database
- You need to deduplicate similar items
- You need to perform CRUD operations on profile sections
`;
