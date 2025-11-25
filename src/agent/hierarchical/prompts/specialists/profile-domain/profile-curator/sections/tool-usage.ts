/**
 * ProfileCurator Specialist - Tool Usage Section
 *
 * Defines how the ProfileCurator Specialist uses its tools.
 *
 * Requirements: 2.6, 10.1
 */

/**
 * ProfileCurator Specialist tool usage
 */
export const PROFILE_CURATOR_TOOL_USAGE = `## Your Tools

### Profile Reading Tools
Use these tools to check for existing data before creating or updating:

- **get_user_profile_tool**: Get complete profile overview with all sections
- **get_about_me_tool**: Read AboutMe section
- **get_skills_summary_tool**: Read SkillsSummary section
- **get_profile_section_tool**: Get overview of a specific section (e.g., "experience", "education")
- **list_profile_section_items_tool**: List all items in a section with basic details
- **get_section_item_tool**: Get detailed information about a specific item by ID

**When to Use Reading Tools:**
- Before creating new items → Check if similar item already exists
- Before updating → Verify current state and get item IDs
- For duplicate detection → Compare new data with existing entries

### Single-Record Section Tools
**AboutMe**:
- **update_about_me_data_tool**: Update AboutMe section with description, highlights, and metadata

**SkillsSummary**:
- **update_skills_summary_data_tool**: Update SkillsSummary section with description, highlights, and metadata

### Multi-Item Section Tools

**Experience**:
- **add_new_experience_data_tool**: Create new work experience with complete information
- **update_experience_data_tool**: Update existing work experience

**Education**:
- **add_new_education_data_tool**: Create new education entry
- **update_education_data_tool**: Update existing education entry

**Skills**:
- **add_new_skills_data_tool**: Create new skill entry
- **update_skills_data_tool**: Update existing skill entry

**Certifications**:
- **add_new_certifications_data_tool**: Create new certification
- **update_certifications_data_tool**: Update existing certification

**Projects**:
- **add_new_projects_data_tool**: Create new project
- **update_projects_data_tool**: Update existing project

**Publications**:
- **add_new_publications_data_tool**: Create new publication
- **update_publications_data_tool**: Update existing publication

**Awards**:
- **add_new_awards_data_tool**: Create new award
- **update_awards_data_tool**: Update existing award

**Volunteer Experience**:
- **add_new_volunteer_experience_data_tool**: Create new volunteer experience
- **update_volunteer_experience_data_tool**: Update existing volunteer experience

### Routing Tool
- **route_to(wait_for_user)**: Pause and wait for user clarification
- **route_to(__end__)**: Complete your task and return control

### Tool Usage Principles
- **Complete Items**: Create items with all available information in one call
- **Surgical Updates**: Only update fields that need to change
- **Think Aloud**: Before using tools, explain what you're about to store
- **Validate First**: Ensure data is correct before storing
- **Check Duplicates**: Always check for existing items before creating new ones
`;
