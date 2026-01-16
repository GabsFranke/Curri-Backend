/**
 * CvAssembler Specialist - Tool Usage Section
 *
 * Defines how and when to use available tools.
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';
import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

export const CV_ASSEMBLER_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Tool Usage

## Workflow Overview

1. Extract tailored content from conversation history
2. Select template (or list templates for user)
3. Create CV metadata with \`create_cv_metadata\`
4. Populate ALL sections using CRUD tools
5. Confirm completion to user

## Template Tools

**list_available_cv_templates**
- Lists all available templates
- Use when template not specified or user needs to choose

**create_cv_metadata**
- Creates CV record with metadata
- **Required**: template_id, title, sections_to_include
- **Optional**: job_context, section_metadata
- **Returns CV ID** - MUST track this for all subsequent operations

## CV Retrieval Tools

**get_cv_by_id**
- Loads existing CV by ID
- Use for viewing or modifying existing CVs

**list_user_cvs**
- Lists all user's CVs
- Use when user wants to see their CVs

## Content Population Tools (CRUD)

After creating CV metadata, populate sections using these tools:

### Summary/About Me
- \`add_summary_item\` or \`add_about_me_item\`

### Experience
- \`add_experience_item\` - Add work experience
- \`update_experience_item\` - Modify experience
- \`delete_experience_item\` - Remove experience

### Skills
- \`add_skills_item\` - Add skills
- \`update_skills_item\` - Modify skills
- \`delete_skills_item\` - Remove skills

### Education
- \`add_education_item\` - Add education
- \`update_education_item\` - Modify education
- \`delete_education_item\` - Remove education

### Projects
- \`add_projects_item\` - Add project
- \`update_projects_item\` - Modify project
- \`delete_projects_item\` - Remove project

### Other Sections
- Certifications, Awards, Publications, Volunteer, Languages
- Each has \`add_*_item\`, \`update_*_item\`, \`delete_*_item\` tools

## Critical Rules

**CV ID Tracking**:
- Store CV ID immediately after \`create_cv_metadata\`
- Use this ID for ALL subsequent CRUD operations
- Never lose track of the CV ID

**Content Source**:
- Extract content from conversation history
- Look for tailored content from upstream processes
- Use provided content exactly as given

**Complete Population**:
- Create CV structure first
- Then populate ALL sections with content
- Never create blank or partially populated CVs

${SPECIALISTS_ROUTE_TOOL}
`;
