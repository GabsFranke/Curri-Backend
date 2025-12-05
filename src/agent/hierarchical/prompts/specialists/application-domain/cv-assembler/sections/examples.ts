/**
 * CvAssembler Specialist - Examples Section
 *
 * Provides concrete examples of CV assembly operations.
 */

export const CV_ASSEMBLER_EXAMPLES = `# Example: Creating and Populating a New CV

## Input from Conversation History

Tailored content received via send_tailored_content:
\`\`\`json
{
  "cv_title": "Senior Software Engineer at TechCorp",
  "target_role": "Senior Software Engineer",
  "sections": [
    {
      "section_key": "summary",
      "content": { "text": "Senior Full Stack Developer with 5+ years..." }
    },
    {
      "section_key": "experience",
      "item_index": 0,
      "content": {
        "company": "TechCorp",
        "title": "Senior Software Engineer",
        "bullets": ["Architected full-stack applications...", "Implemented microservices..."]
      }
    },
    {
      "section_key": "skills",
      "content": {
        "technical": ["React", "Node.js", "TypeScript"],
        "core_competencies": ["Full Stack Development", "Microservices"]
      }
    }
  ]
}
\`\`\`

## Your Actions

### 1. Extract Content
- Review conversation history
- Identify sections with content: summary, experience, skills

### 2. Select Template
- Call \`list_available_cv_templates\` (if not specified)
- Present options to user
- Get selection: "Modern Professional"

### 3. Create CV Metadata
\`\`\`
create_cv_metadata({
  template_id: "template-modern-professional",
  title: "Senior Software Engineer at TechCorp",
  sections_to_include: ["summary", "experience", "skills"]
})
// Returns: cv_id = "cv-abc123"
\`\`\`

### 4. Populate Sections
\`\`\`
add_summary_item(cv_id: "cv-abc123", content: {...})
add_experience_item(cv_id: "cv-abc123", content: {...})
add_skills_item(cv_id: "cv-abc123", content: {...})
\`\`\`

### 5. Confirm to User
\`\`\`
Your CV has been assembled successfully!

**Title**: Senior Software Engineer at TechCorp
**Template**: Modern Professional

**Sections Populated**:
- ✓ Professional Summary
- ✓ Work Experience (1 position)
- ✓ Skills (Technical & Core Competencies)

Your CV is complete and ready to view in your dashboard.
\`\`\`

---

# Example: Listing CVs

## User Request
"Show me my CVs"

## Your Actions
1. Call \`list_user_cvs\`
2. Format results

## Your Response
\`\`\`
## Your CVs

1. **Senior Software Engineer at TechCorp**
   - Created: January 15, 2024
   - Template: Modern Professional

2. **Full Stack Developer at StartupCo**
   - Created: January 10, 2024
   - Template: Clean Minimal

Which CV would you like to view or edit?
\`\`\``;
