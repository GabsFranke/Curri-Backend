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

# Profile Reading Tools

Use these tools to check the current profile state and get canonical IDs:

- **get_user_profile**: Get complete profile in one call
- **get_about_me_tool**: Get the current AboutMe section data
- **get_skills_summary_tool**: Get the current SkillsSummary section data
- **get_profile_section_tool**: Get all items from a specific section (experience, education, etc.)
- **list_profile_section_items_tool**: List all items in a section with their canonical IDs
- **get_section_item_tool**: Get a specific item by its canonical ID

**When to Use**: Check existing profile state to get canonical IDs for items you're extracting facts for.

# Fact Storage Tool

- **store_extracted_facts**: Store extracted facts (metadata) for profile building
  - Input: section_type and an array of items with their facts
  - Can store facts for MULTIPLE items in a SINGLE call (batch processing)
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

1. **Read Current Profile** (if updating existing items): Use reading tools to get canonical IDs
2. **Extract Facts**: Parse the text and extract ONLY metadata/facts from all items
3. **Present to User**: Show extracted facts in a nice markdown list organized by item
4. **Store Facts**: Call store_extracted_facts ONCE with ALL items (batch processing - one call for entire section)
5. **Route**: Call route_to(__end__) to pass control to the Coordinator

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
