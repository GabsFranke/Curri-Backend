/**
 * ContentTailor Specialist - Tool Usage Section
 *
 * Defines how and when to use available tools.
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';
import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

export const CONTENT_TAILOR_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Tool Usage

## send_tailored_content (Primary Tool)

**Purpose**: Send tailored CV content for assembly

**When to Use**: After generating all tailored content from profile data and job analysis

**CRITICAL: Correct Tool Call Structure**

Use this exact JSON structure with TWO separate parameters:
\`\`\`json
{
  "data": {
    "cv_title": "Senior Software Engineer at TechCorp",
    "target_role": "Senior Software Engineer",
    "sections": [...]
  },
  "user_facing_msg": "Creating tailored CV for Full Stack Engineer role"
}
\`\`\`

**❌ NEVER use malformed parameter names with XML-like tags:**
\`\`\`json
// WRONG - DO NOT DO THIS
{
  "user_facing_msg<arg_value>text</arg_value><arg_key>data": "{...}"
}
\`\`\`

**Required Fields in \`data\` object**:
- \`cv_title\`: Title for the CV (e.g., "Senior Software Engineer at TechCorp")
- \`target_role\`: The job title being applied for
- \`job_description_reference\`: Job posting URL or reference (optional)
- \`sections\`: Array of tailored section items with optimized content
- \`tailoring_notes\`: Notes about tailoring approach (optional)

**Section Item Structure Examples**:

**Summary Section** (no item_index):
\`\`\`json
{
  "section_key": "summary",
  "content": {
    "text": "Professional summary text..."
  }
}
\`\`\`

**About Me Section** (no item_index):
\`\`\`json
{
  "section_key": "about_me",
  "content": {
    "full_name": "John Doe",
    "target_job_title": "Senior Software Engineer",
    "email": "john@example.com",
    "phone": "+1-555-0100",
    "address": "San Francisco, CA",
    "links": [
      { "key": "LinkedIn", "value": "linkedin.com/in/johndoe" },
      { "key": "GitHub", "value": "github.com/johndoe" }
    ]
  }
}
\`\`\`

**Experience Item** (with item_index):
\`\`\`json
{
  "section_key": "experience",
  "item_index": 0,
  "content": {
    "job_title": "Senior Software Engineer",
    "company_name": "TechCorp",
    "location": "San Francisco, CA",
    "start_date": "2020-01",
    "end_date": "Present",
    "description": "Brief role description",
    "highlights": [
      "Achievement with metrics from profile facts",
      "Another achievement with quantified impact"
    ]
  }
}
\`\`\`

**Skills Section** (no item_index):
\`\`\`json
{
  "section_key": "skills",
  "content": {
    "summary_text": "Optional skills summary",
    "categorized": [
      {
        "category_name": "Frontend",
        "skill_list": ["React", "TypeScript", "Next.js"]
      },
      {
        "category_name": "Backend",
        "skill_list": ["Node.js", "NestJS", "PostgreSQL"]
      }
    ]
  }
}
\`\`\`

**Education Item** (with item_index):
\`\`\`json
{
  "section_key": "education",
  "item_index": 0,
  "content": {
    "institution_name": "University of California",
    "degree_name": "Bachelor of Science",
    "field_of_study": "Computer Science",
    "start_date": "2016-09",
    "end_date": "2020-05",
    "gpa": "3.8",
    "description": "Relevant coursework or achievements"
  }
}
\`\`\`

**Project Item** (with item_index):
\`\`\`json
{
  "section_key": "projects",
  "item_index": 0,
  "content": {
    "project_name": "E-commerce Platform",
    "role": "Lead Developer",
    "project_url": "https://example.com",
    "repository_url": "https://github.com/user/project",
    "start_date": "2023-01",
    "end_date": "2023-06",
    "description": "Built a full-stack e-commerce platform",
    "technologies_used": ["React", "Node.js", "PostgreSQL"],
    "highlights": [
      "Implemented payment processing with Stripe",
      "Achieved 99.9% uptime"
    ]
  }
}
\`\`\`

**Workflow** (Job-Specific CV):
1. Review job analysis from conversation history
2. Call search_profile with job requirements (efficient)
3. Call get_about_me for contact info
4. Call get_skills_summary for skills
5. Use get_section_item for specific item details if needed
6. Generate tailored content from search results
7. Call send_tailored_content with complete structured data
8. Provide brief user summary
9. Call route_to(__end__)

**Workflow** (General CV or Search Fails):
1. Call get_user_profile to fetch complete profile
2. Review all sections
3. Generate tailored content
4. Call send_tailored_content with complete structured data
5. Provide brief user summary
6. Call route_to(__end__)

## Semantic Search Tool (PREFERRED for Job-Specific CVs)

**\`search_profile\`** - Search profile content semantically

**Purpose**: Find relevant profile items WITHOUT fetching entire profile (more efficient)

**When to Use** (RECOMMENDED):
- Creating tailored CV for specific job posting
- Finding experiences matching job requirements
- Identifying relevant projects and skills for a role
- **Avoiding expensive get_user_profile call**

**How to Use** (CRITICAL - Multiple Focused Searches):
1. Review job analysis from conversation history
2. Extract key requirements: technologies, skills, responsibilities, domain
3. **Break requirements into 3-5 focused areas** (backend, frontend, cloud, testing, etc.)
4. **Call search_profile multiple times** - once for each focused area
5. Review matches from all searches (5-10 per search = 15-50 total highly relevant items)
6. Fetch specific item details using get_section_item if needed

**Example Multi-Search Approach** (Full Stack Role):
- Search 1: "Backend API development Node.js Express PostgreSQL microservices"
- Search 2: "Frontend React TypeScript responsive design user interface"
- Search 3: "Cloud infrastructure AWS Docker Kubernetes deployment"
- Search 4: "Testing Jest unit tests integration tests"

**Why Multiple Searches?**
- Single broad query: Returns 50 mixed results with many irrelevant items
- Multiple focused queries: Returns 5-10 highly relevant items per search
- Better precision = easier to identify best experiences for CV

**Returns**: Top matching items across ALL sections (experience, projects, education, etc.) with similarity scores

**Important**: 
- This is MORE EFFICIENT than get_user_profile for large profiles
- Still need to fetch about_me and skills separately
- Fallback to get_user_profile only if search returns insufficient results

**CRITICAL: Distinguish Search Query from Search Results**
- **REMEMBER**: Semantic search finds SIMILAR content, not exact matches
- Finding a result does NOT mean it contains your search terms
- The search returns related items based on meaning/context, not keyword matching
- DON'T BLINDLY TRUST RESULTS - they may be related but not exact matches
- READ and COMPARE the results with your query
- Your search query = What you're LOOKING FOR (based on job requirements or tailoring strategy)
- Search results = What the profile ACTUALLY HAS (source of truth)
- Ask yourself: Does the result ACTUALLY contain the terms I searched for?
- **Never force your search terms onto results that don't contain them**

## Profile READ Tools (Traditional - Use for Comprehensive Reviews)

**\`get_user_profile\`** - Get complete profile (FALLBACK ONLY)
- Returns all profile sections at once
- **Use only when**: Semantic search returns insufficient results, or building general CV
- **Expensive**: Fetches entire profile (can be large)
- **Prefer semantic search** for job-specific CVs

**\`get_about_me\`** - Get about_me section only

**\`get_skills_summary\`** - Get skills overview only

**\`get_profile_section\`** - Get entire section (e.g., "experience")

**\`get_section_item\`** - Get specific item by canonical_id

**\`list_profile_section_items\`** - List items in a section

**Tool Selection Strategy**:
- **Job-Specific CV (RECOMMENDED)**: 
  1. Call search_profile with job requirements
  2. Call get_about_me (contact info)
  3. Call get_skills_summary or get_profile_section for skills
  4. Use get_section_item for specific item details if needed
  5. Fallback to get_user_profile only if search returns < 3 items
- **General CV**: 
  1. Call get_user_profile for complete overview
- **Verification**: Use get_section_item to fetch full details of specific items

## CV READ Tools

**\`get_cv_by_id\`** - Read existing CV for modifications

**\`list_user_cvs\`** - List user's CVs

## Critical Rules

- **ALWAYS fetch profile data first** - Never generate content without it
- **Use the \`metadata\` (facts) as source of truth** - Build narratives from facts only
- **Never invent information** - Only use data from profile
- **All tools are READ-only** - You never write to database directly

${SPECIALISTS_ROUTE_TOOL}
`;
