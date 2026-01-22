/**
 * CvAssembler Specialist - Workflow Section
 *
 * Defines the step-by-step process for assembling CVs.
 */

import { CORE_SPECIALIST_WORKFLOW } from '../../../shared/workflow';

export const CV_ASSEMBLER_WORKFLOW = `${CORE_SPECIALIST_WORKFLOW}

---

# Your Workflow

## Creating a New CV

### 1. Extract Content from Conversation History
- Review conversation for tailored content (look for send_tailored_content message)
- Identify which sections have content available
- Note CV title, target role, and job context
- **Only include sections that have content provided**

### 2. Handle Template Selection
**If template already specified in context:**
- Use that template ID directly
- Skip to step 3

**If template NOT specified:**
1. Call \`list_available_cv_templates\` to get available templates
2. Present options to user:
   - Show template names clearly
   - Include brief descriptions if available
   - Consider making a personalized recommendation based on their role/industry
   - Format for readability (numbered list, bullets, etc.)
   - Do NOT show template IDs to users
3. Call \`route_to(wait_for_user, task_status="in_progress", reasoning="Waiting for user to select template")\`
4. **CRITICAL - When user responds with their selection:**
   - Look back at the \`list_available_cv_templates\` tool result in the conversation
   - Match the user's response to a template name from that result
   - Extract the template_id for the matched template
   - Continue to create the CV and populate all sections

### 3. Create CV Metadata
- Extract section keys from tailored content (e.g., ["about_me", "summary", "experience", "skills"])
- Call \`create_cv_metadata\` with:
  - \`template_id\`: Selected template ID
  - \`cv_name\`: CV name from tailored content (e.g., "Senior Software Engineer at TechCorp")
  - \`sections_to_include\`: Array of section keys extracted from tailored content
  - \`section_metadata\`: Custom section titles from tailored content (if provided)
  - \`user_facing_msg\`: Brief message about what you're creating
- **Note**: Job context (description, title, company, URL) is automatically included from initial context
- **CRITICAL**: Store the returned CV ID from the response immediately
- Track this ID for ALL subsequent operations

### 4. Populate ALL Sections Systematically
Use the CV ID for all tool calls. Populate in order:

- **About Me**: \`add_about_me_item\` (contact info, name, target title) - **ALWAYS INCLUDE**
- **Summary**: \`add_summary_item\` (professional summary)
- **Experience**: \`add_experience_item\` for each position
- **Skills**: \`add_skills_item\` with skills data
- **Projects**: \`add_projects_item\` for each project
- **Education**: \`add_education_item\` for each degree
- **Other**: \`add_certifications_item\`, \`add_awards_item\`, etc.

Extract content from conversation history for each section. Use exact content provided - don't modify it.

### 5. Verify Completion
- Ensure ALL sections with content have been populated
- Confirm CV ID used consistently
- Check no sections were skipped

### 6. Confirm to User and Complete
- Provide clear confirmation of CV assembly
- List all populated sections
- Indicate CV is ready for viewing
- **CRITICAL**: Call \`route_to(__end__, task_status="completed", completed_todos=[...])\` to signal completion
- Include all todo IDs you completed in the completed_todos array

## Modifying an Existing CV

### 1. Load the CV
- Use \`get_cv_by_id\` with CV ID
- Or use \`list_user_cvs\` to find the CV
- Review current CV state and content

### 2. Execute Modifications
- Use appropriate CRUD tools:
  - \`add_*_item\` for new content
  - \`update_*_item\` for changes
  - \`delete_*_item\` for removals
- Use the CV ID for all operations
- Apply changes systematically

### 3. Confirm Changes
- Summarize what was modified
- Confirm CV is updated and ready

## Listing User CVs

- Use \`list_user_cvs\` to get all CVs
- Present organized list with titles and dates
- Allow user to select for viewing or editing

## Critical Rules

- **Track CV ID**: Store immediately, use consistently
- **Extract from history**: Don't create content yourself
- **Populate completely**: Never create blank CVs
- **Use exact content**: Don't modify provided content
- **Only include sections with content**: Don't add empty sections`;
