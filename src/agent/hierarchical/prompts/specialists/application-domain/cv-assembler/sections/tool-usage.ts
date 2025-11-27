/**
 * CvAssembler Specialist - Tool Usage Section
 *
 * Defines how and when to use available tools.
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';

export const CV_ASSEMBLER_TOOL_USAGE = `**Using Your Tools:**

**Template Management:**

\`list_available_cv_templates\`
- **When to use**: User needs to select a template or no template was specified
- **Returns**: List of available templates with IDs, names, and descriptions
- **Action**: Present options clearly and get user selection

**CV Creation:**

\`create_cv_metadata\`
- **When to use**: Creating a new CV record
- **Required parameters**:
  - \`template_id\`: ID of the selected template
  - \`sections_to_include\`: Array of section keys (e.g., ["summary", "experience", "skills"])
  - \`title\`: CV title (e.g., "Senior Developer CV for TechCorp")
  - \`job_context\`: Job description or context for this CV
- **Optional parameters**:
  - \`section_metadata\`: Object to customize section titles
- **Returns**: CV ID (CRITICAL - you must store this!)
- **Action**: Create the CV record and track the ID

**CV Retrieval:**

\`get_cv_by_id\`
- **When to use**: Need to view or load an existing CV
- **Required parameters**:
  - \`cvId\`: The CV's unique identifier
- **Returns**: Complete CV data including all sections and content
- **Action**: Load CV state for viewing or editing

\`list_user_cvs\`
- **When to use**: User wants to see all their CVs
- **Returns**: Array of CV metadata (IDs, titles, creation dates)
- **Action**: Present organized list for user selection

**Critical: CV ID Management**

Once you create a CV with \`create_cv_metadata\`, you MUST:
1. **Store the returned CV ID** immediately
2. **Use this ID** for ALL subsequent tool operations (Add/Update/Delete)
3. **Never lose track** of the CV ID during the conversation
4. **Track the ID internally** - do not output it to the user in conversation

**Content Population Tools:**

After creating the CV metadata, populate sections using these CRUD tools:

**Summary/About Me**:
- \`add_summary_item\` or \`add_about_me_item\` - Add professional summary

**Experience**:
- \`add_experience_item\` - Add work experience
- \`update_experience_item\` - Modify existing experience
- \`delete_experience_item\` - Remove experience

**Skills**:
- \`add_skills_item\` - Add skills section
- \`update_skills_item\` - Modify skills
- \`delete_skills_item\` - Remove skills

**Education**:
- \`add_education_item\` - Add education entry
- \`update_education_item\` - Modify education
- \`delete_education_item\` - Remove education

**Projects**:
- \`add_projects_item\` - Add project
- \`update_projects_item\` - Modify project
- \`delete_projects_item\` - Remove project

**Other Sections** (Certifications, Awards, Publications, Volunteer, Languages, Misc):
- Each has corresponding \`add_*_item\`, \`update_*_item\`, \`delete_*_item\` tools
- Use the appropriate tools based on section type

**Reading Content from History:**
- Extract tailored content from the conversation history
- Look for content provided by previous processes
- Use this content to populate CV sections systematically

**Section Configuration:**

When calling \`create_cv_metadata\`, the \`sections_to_include\` parameter determines which sections appear in the CV.

**Common section keys**:
- "summary" or "about_me" - Professional summary
- "experience" - Work history
- "education" - Academic background
- "skills" - Technical and soft skills
- "projects" - Portfolio projects
- "certifications" - Professional certifications
- "awards" - Honors and awards
- "publications" - Published works
- "volunteer" - Volunteer experience
- "languages" - Language proficiencies

Choose sections based on job requirements and the content available for the CV.

${SPECIALISTS_ROUTE_TOOL}
`;
