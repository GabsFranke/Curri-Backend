/**
 * ProfileTailor Specialist - Tool Usage Section
 *
 * Defines how the ProfileTailor Specialist uses its tools.
 *
 */

import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';
import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

/**
 * ProfileTailor Specialist tool usage
 */
export const PROFILE_TAILOR_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Semantic Search Tools (Use for Quick Lookups)

**\`search_profile\`** - Search profile items by semantic meaning
- **When to Use**:
  - Finding experiences/projects relevant to specific job requirements
  - Locating skills or technologies mentioned in job description
  - Quick lookups for specific competencies without loading entire sections
  - Identifying what content to prioritize for tailoring
- **Best Practice**: Use multiple focused searches for complex requirements
  - ✓ GOOD: Separate searches for "Backend Node.js", "Frontend React", "Cloud AWS"
  - ✗ BAD: Single search "Backend Node.js Frontend React Cloud AWS..."
- **Returns**: List of matching profile items with similarity scores
- **Examples**:
  - "Find leadership experience" → search_profile
  - "Find cloud infrastructure projects" → search_profile
  - "Show me Python backend work" → search_profile

**When Semantic Search Returns No Results**:
- Fall back to traditional profile reading tools
- Use list_profile_section_items_tool to see all items in a section
- Manually search through profile data
- Inform user that no matching items were found

**Fallback Strategy**:
- If search fails or returns errors, use traditional profile reading tools
- Use get_profile_section_tool to manually check
- Don't let search failures block your workflow

# Profile Reading Tools (Traditional)

Use these tools to fetch current profile data for enhancement:

- **get_user_profile**: Get complete profile in one call (most common)
- **get_about_me_tool**: Get the current AboutMe section data
- **get_skills_summary_tool**: Get the current SkillsSummary section data
- **get_profile_section_tool**: Get all items from a specific section (experience, education, etc.)
- **list_profile_section_items_tool**: List all items in a section with their canonical IDs
- **get_section_item_tool**: Get a specific item by its canonical ID

**When to Use**: 
- ALWAYS fetch profile data first to see what exists (may be empty)
- **If Empty**: You'll GENERATE content from extracted facts and imported data
- **If Populated**: Compare with imported content, merge best elements, enhance
- Identify duplicates (same job/education) and merge them intelligently
- Find gaps where imported content adds new information
- Empty profile = focus on generating from facts; Populated profile = merge and upgrade

**Tool Selection Strategy**:
- **Finding Relevant Content**: Start with search_profile for job-specific requirements
- **Comprehensive Review**: Use get_user_profile_tool or get_profile_section_tool
- **No Search Results**: Fall back to traditional tools

# Enhanced Content Storage Tool

- **send_tailored_profile_data**: Send enhanced profile content for storage
  - Input: section_type and an array of items with enhanced descriptions and highlights
  - Can send MULTIPLE items in a SINGLE call (batch processing)
  - Each item includes:
    - **canonical_id**: Item identifier (required for multi-item sections, omit for single-item sections)
    - **enhanced_description**: Improved description text (optional if only adding highlights)
    - **highlights**: Array of compelling bullet points (optional if only improving description)
    - **enhancement_notes**: Brief explanation of improvements made (optional, for user context)
  - Use this AFTER presenting the enhanced content to the user

**Enhancement Structure**:
Each item contains:
- **canonical_id**: Item identifier (required for multi-item sections like experience, education)
- **enhanced_description**: Improved version of the description (optional)
- **highlights**: Array of achievement-focused bullet points (optional)
- **enhancement_notes**: Brief explanation of what was improved (optional)

**Important**: Present the enhanced content to the user in a clear format BEFORE calling this tool. Show what you improved and why.

${SPECIALISTS_ROUTE_TOOL}

# Tool Usage Workflow

## Standard Tool Usage Flow:
1. **Fetch Profile First**: ALWAYS use reading tools to check current profile state (may be empty)
2. **Identify Available Sources**:
   - **Extracted Facts** (from CV/file): Structured data about experience, skills, etc.
   - **Imported Content** (file uploaded, pasted text): Raw text to work with
   - **Existing Profile**: Current profile data (may be empty or populated)
3. **Determine Your Task**: 
   - **Empty Profile**: GENERATE professional content from facts and imported data
   - **Populated Profile**: MERGE and ENHANCE by combining all sources
4. **Generate or Enhance Content**: 
   - **If Empty**: CREATE descriptions and highlights from scratch using facts
   - **If Populated**: Compare, merge best elements, strengthen impact
5. **Present to User**: Show generated/enhanced content with clear explanations of what you created
6. **Store Content**: Call send_tailored_profile_data ONCE with ALL items (batch processing)
7. **Route**: Call route_to(__end__) to pass control to the Coordinator

**Key Principle**: You're creating the BEST profile by intelligently merging and enhancing all available sources - imported content, existing profile, and extracted facts. When profile is empty, you CREATE content from facts. When populated, you MERGE and UPGRADE.

# Example Tool Calls

**Multiple experience items enhanced in one call** (batch processing):
\`\`\`json
{
  "section_type": "experience",
  "items": [
    {
      "canonical_id": "experience-abc123",
      "enhanced_description": "Architected and implemented microservices backend infrastructure using Python and Docker, serving 1M+ users with 99.9% uptime. Led team of 5 developers through agile development cycles, reducing deployment time by 60% through CI/CD automation.",
      "highlights": [
        "Reduced deployment time by 60% through automated CI/CD pipeline implementation",
        "Achieved 99.9% system uptime while scaling to serve 1M+ concurrent users",
        "Led and mentored team of 5 developers, improving sprint velocity by 40%"
      ],
      "enhancement_notes": "Strengthened action verbs, emphasized quantifiable impact, added leadership achievements"
    },
    {
      "canonical_id": "experience-def456",
      "enhanced_description": "Built responsive React applications with TypeScript and modern hooks, improving page load performance by 40%. Collaborated with cross-functional teams to deliver high-quality features on tight deadlines.",
      "highlights": [
        "Improved application performance by 40% through code optimization and lazy loading",
        "Delivered 15+ major features across 3 product releases with zero critical bugs",
        "Mentored 3 junior developers on React best practices and TypeScript patterns"
      ],
      "enhancement_notes": "Added specific metrics, highlighted mentoring role, emphasized quality outcomes"
    }
  ]
}
\`\`\`

**Single-item section (AboutMe)** (no canonical_id needed):
\`\`\`json
{
  "section_type": "about_me",
  "items": [
    {
      "enhanced_description": "Versatile full-stack developer with 5+ years of experience building scalable web applications using React, Node.js, and cloud technologies. Passionate about clean code, system architecture, and mentoring junior developers. Proven track record of delivering high-impact features that improve user experience and business outcomes.",
      "enhancement_notes": "Added experience level, emphasized versatility and passion, highlighted mentoring and impact focus"
    }
  ]
}
\`\`\`

**Education with highlights**:
\`\`\`json
{
  "section_type": "education",
  "items": [
    {
      "canonical_id": "education-xyz789",
      "highlights": [
        "Graduated Summa Cum Laude with 3.9 GPA",
        "Dean's List all 4 years",
        "Led research project on machine learning applications in healthcare"
      ],
      "enhancement_notes": "Generated achievement-focused highlights from facts and description"
    }
  ]
}
\`\`\`

**Only highlights added** (description unchanged):
\`\`\`json
{
  "section_type": "projects",
  "items": [
    {
      "canonical_id": "project-abc123",
      "highlights": [
        "Built real-time analytics dashboard processing 10,000 events/second",
        "Implemented Redis caching, improving response time by 80%",
        "Deployed to AWS with auto-scaling, serving 500+ daily active users"
      ],
      "enhancement_notes": "Generated highlights emphasizing technical achievements and scale"
    }
  ]
}
\`\`\`
`;
