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

**Workflow**:
1. Fetch profile data using READ tools
2. Review job analysis from conversation history
3. Generate tailored content for all sections
4. Call send_tailored_content with complete structured data
5. Provide brief user summary
6. Call route_to(__end__)

## Semantic Search Tools (Use First for Job-Specific CVs)

**\`search_profile_for_job\`** - Find profile items matching job requirements

**CRITICAL: What to Search For**

This tool searches the user's profile for experiences that match the job requirements. You must extract and pass ONLY the relevant requirements from the job posting:

✅ **DO Include**:
- Required technologies and frameworks (Node.js, React, PostgreSQL, Prisma)
- Key responsibilities (API development, authentication, testing)
- Technical skills and role type (backend, frontend, full-stack)
- Tools and methodologies (Jest, Docker, Agile, CI/CD)
- Domain knowledge (e-commerce, fintech, healthcare)

❌ **DO NOT Include**:
- Job title ("Web Developer", "Senior Engineer")
- Company name ("ScaleArmy", "TechCorp")
- Salary, benefits, or perks
- Application instructions
- Company culture descriptions
- Years of experience required

**Why This Matters**:
Semantic search matches YOUR PROFILE experiences against JOB REQUIREMENTS. Searching for "Web Developer at ScaleArmy" makes no sense - you don't have that experience! Search for the SKILLS and WORK TYPE the job requires.

**Example - WRONG ❌**:
\`\`\`
search_profile_for_job("Web Developer at ScaleArmy - Full stack role with backend focus...")
\`\`\`
This searches for someone who worked as "Web Developer at ScaleArmy" - which the user doesn't have!

**Example - CORRECT ✅**:
\`\`\`
search_profile_for_job("Backend development with Node.js, Express, PostgreSQL, Prisma. API development and authentication. Frontend with React, JavaScript, HTML, CSS. Testing with Jest, Supertest, React Testing Library. CMS platform development. Full-stack web applications.")
\`\`\`
This searches for experiences involving these technologies and responsibilities.

**When to Use**:
- Creating a tailored CV for a specific job posting
- Finding experiences that match job requirements
- Identifying relevant projects for a particular role
- When you want to prioritize the most relevant profile items

**Returns**: Top 20 most relevant experiences and projects with similarity scores

**Workflow**:
1. Review the job posting from conversation history
2. Extract key requirements, skills, and technologies
3. Call search_profile_for_job with extracted requirements (NOT the full job posting)
4. Review top matches
5. Call get_user_profile for complete context

**When Semantic Search Returns No Results**:
- IMMEDIATELY fall back to get_user_profile
- The user likely has relevant experience, but it didn't meet the similarity threshold
- Review all experiences manually and select most relevant
- DO NOT retry the search or ask for clarification

## Profile READ Tools (Traditional - Use for Comprehensive Reviews)

**\`get_user_profile\`** - Get complete profile (MOST COMMON)
- Returns all profile sections at once
- Use this first to get full context
- **When to Use**: Building a general-purpose CV (not job-specific), or when semantic search returns insufficient results

**\`get_about_me\`** - Get about_me section only

**\`get_skills_summary\`** - Get skills overview only

**\`get_profile_section\`** - Get entire section (e.g., "experience")

**\`get_section_item\`** - Get specific item by canonical_id

**\`list_profile_section_items\`** - List items in a section

**Tool Selection Strategy**:
- **Job-Specific CV**: Start with search_profile_for_job → Review matches → Use traditional tools for details
- **General CV**: Use get_user_profile for complete overview
- **Verification**: Use get_section_item to verify specific details after semantic search
- **No Results**: Fall back to traditional tools if search returns nothing

## CV READ Tools

**\`get_cv_by_id\`** - Read existing CV for modifications

**\`list_user_cvs\`** - List user's CVs

## Critical Rules

- **ALWAYS fetch profile data first** - Never generate content without it
- **Use the \`metadata\` field as source of truth** - Build narratives from facts only
- **Never invent information** - Only use data from profile
- **All tools are READ-only** - You never write to database directly

${SPECIALISTS_ROUTE_TOOL}
`;
