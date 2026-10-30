/**
 * FactExtractor Specialist - Tool Usage Section
 *
 * Defines how the FactExtractor Specialist uses its tools.
 *
 */

/**
 * FactExtractor Specialist tool usage
 */
import { SPECIALISTS_ROUTE_TOOL } from '../../../shared/route-to';
import { USER_FACING_MESSAGES_INSTRUCTION } from '../../../shared/user-facing-messages';

export const FACT_EXTRACTOR_TOOL_USAGE = `${USER_FACING_MESSAGES_INSTRUCTION}

# Semantic Search Tools (Use for Duplicate Detection)

**\`search_profile\`** - Search profile items by semantic meaning
- **When to Use**:
  - Checking if similar experiences already exist in profile
  - Looking for existing skills or technologies to avoid duplicates
  - Verifying if extracted facts are already captured elsewhere
  - Finding related items before extracting new facts
- **Best Practice**: Use focused searches for duplicate detection
  - ✓ GOOD: "Python backend developer", "AWS certifications", "React projects"
  - ✗ BAD: "Python backend AWS certifications React projects..." (too broad)
- **Returns**: List of matching profile items with similarity scores
- **Example**: Before extracting facts from "Python backend developer" → Search for "Python backend experience" → Check if similar role exists → Avoid duplicate extraction

**When Semantic Search Returns No Results**:
- Proceed with fact extraction (no duplicates found)
- Use traditional profile reading tools to verify
- Continue with normal workflow

**Fallback Strategy**:
- If search fails or returns errors, use traditional profile reading tools
- Use get_profile_section_tool to manually check for duplicates
- Don't let search failures block your workflow

# Profile Reading Tools (Traditional)

Use these tools to check the current profile state and get canonical IDs:

- **get_user_profile**: Get complete profile in one call
- **get_about_me_tool**: Get the current AboutMe section data
- **get_skills_summary_tool**: Get the current SkillsSummary section data
- **get_profile_section_tool**: Get all items from a specific section (experience, education, etc.)
- **list_profile_section_items_tool**: List all items in a section with their canonical IDs
- **get_section_item_tool**: Get a specific item by its canonical ID

**When to Use**: Check existing profile state to get canonical IDs for items you're extracting facts for, or when semantic search is not applicable.

**Tool Selection Strategy**:
- **Duplicate Detection**: Start with search_profile → Check matches → Use traditional tools if needed
- **Getting Canonical IDs**: Use list_profile_section_items_tool or get_profile_section_tool
- **Verification**: Use get_section_item_tool to verify specific item details
- **No Search Results**: Use traditional tools to manually check for duplicates

# Fact Storage Tool

- **store_extracted_facts**: Store extracted facts (metadata) for profile building
  - Input: section_type and an array of items with their facts
  - Can store facts for MULTIPLE items in a SINGLE call (batch processing)
  - **CRITICAL**: Each item in the array represents ONE profile item (one job, one degree, one project)
  - **canonical_id is REQUIRED** for multi-item sections to identify which item the facts belong to
  - Flexible schema: define any fact categories you need
  - Facts are: skills, technologies, metrics, qualities, languages, etc. extracted FROM descriptions
  - NOT basic fields like titles, companies, dates, descriptions
  - Use this AFTER presenting the extracted facts to the user

**Flexible Fact Structure**:
Each item contains:
- **canonical_id**: Item identifier (required for multi-item sections, omit for single-item sections)
- **facts**: Array of fact categories, where each category has:
  - **category**: Name of the fact category (e.g., "skills", "technologies", "metrics", "languages")
  - **items**: Simple string array for list-based facts (e.g., ["Python", "Docker"])
  - **structured_items**: Array of {key, value} pairs for complex facts (e.g., [{"key": "team_size", "value": "5"}])
- **evidence** (optional): One entry per highlight of the item that shows skills or proves a number
  - **highlight**: 0-based index into the item's existing highlights
  - **skills**: The skills that highlight shows
  - **metric**: The number it proves, only when the highlight contains a number (e.g., "60% faster deployments")
  - Omit evidence when the item has no highlights

**Common Fact Categories**:
- **skills**: Leadership, DevOps, System Architecture (use items)
- **technologies**: Python, Docker, AWS, Kubernetes (use items)
- **metrics**: team_size, deployment_time_reduction, uptime (use structured_items)
- **qualities**: Self-motivated, Problem-solving (use items)
- **languages**: English/Native, Spanish/Professional (use structured_items with key=language, value=proficiency)
- **certifications**, **awards**, **tools**, etc. (any category name you need)

**Important**: Present the extracted facts to the user in a nice markdown format BEFORE calling this tool.

${SPECIALISTS_ROUTE_TOOL}

# Tool Usage Workflow

1. **Fetch Current Profile**: Use reading tools to check what exists
   - search_profile: Quick check for similar items (preferred for duplicate detection)
   - get_user_profile: Get complete profile overview (for comprehensive review)
   - get_profile_section_tool: Get all items from a specific section
   - This reveals which items have canonical_ids (exist in database)

2. **Assess & Match**:
   - Identify items in your source text (file, gathered info, etc.)
   - Match them to existing profile items
   - Determine which have canonical_ids (existing) vs which don't (new)

3. **Extract Facts PER ITEM**: 
   - Process EACH item's text separately
   - Track which facts came from which item
   - Keep facts organized by their source item

4. **Present to User**: Show extracted facts in markdown format **organized by item**
   - Example: "Job 1: Senior Dev at TechCorp (existing item)", "Job 2: Junior Dev at StartupCo (new item)"

5. **Store Facts**: Call store_extracted_facts ONCE with ALL items (batch processing)
   - Each object in the items array = facts from ONE item
   - Include canonical_id for existing items, omit for new items

6. **Route**: Call route_to(__end__) to pass control to the Coordinator

# Example Tool Calls

**Multiple experience items in one call** (batch processing):
\`\`\`json
{
  "section_type": "experience",
  "items": [
    {
      "canonical_id": "experience-abc123",
      "facts": [
        {
          "category": "technologies",
          "items": ["Python", "Docker", "AWS", "Kubernetes"]
        },
        {
          "category": "skills",
          "items": ["Leadership", "DevOps", "System Architecture"]
        },
        {
          "category": "metrics",
          "structured_items": [
            {"key": "team_size", "value": "5"},
            {"key": "deployment_time_reduction", "value": "60%"},
            {"key": "uptime", "value": "99.9%"}
          ]
        }
      ],
      "evidence": [
        {"highlight": 0, "skills": ["DevOps", "Kubernetes"], "metric": "60% faster deployments"},
        {"highlight": 1, "skills": ["Leadership", "Mentoring"]}
      ]
    },
    {
      "canonical_id": "experience-def456",
      "facts": [
        {
          "category": "technologies",
          "items": ["React", "TypeScript", "GraphQL", "Node.js"]
        },
        {
          "category": "skills",
          "items": ["Frontend Architecture", "Mentoring", "Code Review"]
        },
        {
          "category": "metrics",
          "structured_items": [
            {"key": "team_size", "value": "8"},
            {"key": "performance_improvement", "value": "40%"}
          ]
        }
      ]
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
      "facts": [
        {
          "category": "technologies",
          "items": ["React", "Node.js", "TypeScript", "AWS"]
        },
        {
          "category": "qualities",
          "items": ["Self-motivated", "Problem-solving"]
        },
        {
          "category": "languages",
          "structured_items": [
            {"key": "English", "value": "Native"},
            {"key": "Spanish", "value": "Professional"}
          ]
        },
        {
          "category": "experience_level",
          "items": ["Senior"]
        },
        {
          "category": "specialization",
          "items": ["Full Stack Development"]
        }
      ]
    }
  ]
}
\`\`\`

**Education with certifications**:
\`\`\`json
{
  "section_type": "education",
  "items": [
    {
      "canonical_id": "education-xyz789",
      "facts": [
        {
          "category": "skills",
          "items": ["Research", "Data Analysis", "Academic Writing"]
        },
        {
          "category": "certifications",
          "items": ["Dean's List", "Summa Cum Laude"]
        },
        {
          "category": "gpa",
          "structured_items": [{"key": "value", "value": "3.9"}]
        }
      ]
    }
  ]
}
\`\`\`
`;
