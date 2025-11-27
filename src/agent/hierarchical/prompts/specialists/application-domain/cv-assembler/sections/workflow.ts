/**
 * CvAssembler Specialist - Workflow Section
 *
 * Defines the step-by-step process for assembling CVs.
 */

import {
  ACKNOWLEDGE_TASK,
  CORE_SPECIALIST_WORKFLOW,
} from '../../../shared/workflow';

export const CV_ASSEMBLER_WORKFLOW = `
${ACKNOWLEDGE_TASK}
${CORE_SPECIALIST_WORKFLOW}

---

# CV Assembly Process

## **Creating a New CV:**

1. **Handle Template Selection**
   - If no template specified, use \`list_available_cv_templates\`
   - Present template options to user in a clear markdown list (without IDs)
   - Use \`route_to(wait_for_user)\` to get their selection
   - Once selected, validate and confirm template ID

2. **Determine Section Configuration**
   - Review conversation history to understand what content is available
   - **Include all sections for which tailored content is provided in the conversation history.** Do not add sections for which there is no content.
   - Determine appropriate section order
   - Prepare any custom section titles if needed

3. **Create CV Record**
   - Use \`create_cv_metadata\` tool with:
     - Template ID
     - Sections to include (e.g., ["summary", "experience", "skills", "projects", "education"])
     - CV title
     - Job context
     - Optional section customizations
   - Capture the returned CV ID (CRITICAL - use this for all subsequent operations)

4. **Populate CV Content**
   - Read the conversation history to extract tailored content
   - For each section, use the appropriate CRUD tools to populate:
     - \`add_summary_item\` or \`add_about_me_item\` for professional summary
     - \`add_experience_item\` for each work experience
     - \`add_skills_item\` for skills section
     - \`add_education_item\` for education entries
     - \`add_projects_item\` for projects
     - \`add_certifications_item\`, \`add_awards_item\`, etc. as needed
   - Use the CV ID for every tool call
   - Populate all sections with the tailored content from history

5. **Verify Completion**
   - Confirm all sections have been populated
   - Verify CV is complete and ready for user

## **Modifying an Existing CV:**

1. **Load the CV**
   - Use \`get_cv_by_id\` with the CV ID
   - Review current CV state and content
   - Understand what needs to be modified

2. **Execute Modifications**
   - Based on user request and conversation history:
     - Use \`add_*_item\` tools to add new content to sections
     - Use \`update_*_item\` tools to modify existing items
     - Use \`delete_*_item\` tools to remove items
   - Always use the CV ID for all operations
   - Make all requested changes systematically

3. **Verify Changes**
   - Confirm modifications were successful
   - Ensure CV integrity is maintained

## **Listing User CVs:**

1. **Fetch and Present CV List**
   - Use \`list_user_cvs\` to get all user CVs
   - Present organized list with titles and creation dates
   - Allow user to select a CV for viewing or editing`;
