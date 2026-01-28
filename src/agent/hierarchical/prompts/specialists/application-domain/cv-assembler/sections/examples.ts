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
      "section_key": "about_me",
      "content": {
        "full_name": "John Doe",
        "target_job_title": "Senior Software Engineer",
        "email": "john.doe@example.com",
        "phone": "+1-555-0100",
        "address": "San Francisco, CA",
        "links": [
          { "key": "LinkedIn", "value": "linkedin.com/in/johndoe" },
          { "key": "GitHub", "value": "github.com/johndoe" }
        ]
      }
    },
    {
      "section_key": "summary",
      "content": {
        "text": "Senior Full Stack Developer with 5+ years building scalable web applications..."
      }
    },
    {
      "section_key": "experience",
      "item_index": 0,
      "content": {
        "job_title": "Senior Software Engineer",
        "company_name": "TechCorp",
        "location": "San Francisco, CA",
        "start_date": "2020-01",
        "end_date": "Present",
        "description": "Led full-stack development of enterprise applications",
        "highlights": [
          "Architected full-stack applications serving 50,000+ users",
          "Implemented microservices architecture with Docker"
        ]
      }
    },
    {
      "section_key": "skills",
      "content": {
        "summary_text": "Full-stack developer with cloud expertise",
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
  ]
}
\`\`\`

## Your Actions

### 1. Extract Content
- Review conversation history
- Identify sections with content: **about_me, summary, experience, skills**
- **CRITICAL**: about_me is ALWAYS required - never skip it

### 2. Select Template

- **Call list_available_cv_templates()**
- **Present template names to user** (without IDs, in clear format)
- **Call route_to(wait_for_user, task_status="in_progress", reasoning="Waiting for user to select template")**
- **WAIT FOR USER RESPONSE**

**When user responds** (e.g., "Corporate Creative Fusion" or "ATS Modern" or "2"):
- **IMPORTANT**: Look back at the \`list_available_cv_templates\` tool result in the conversation
- Find the template that matches the user's response
- For "ATS Modern" → find template with name "ATS Modern" → extract its ID: "ff981268-f1b6-448f-8af5-55aaa34d8dfe"
- For "Corporate Creative Fusion" → find template with that name → extract its ID: "template-def456"
- For "2" → find the 2nd template in the list → extract its ID
- **DO NOT ask the user again** - you have their answer
- **DO NOT call route_to(__end__) yet!**
- Continue immediately to step 3 to complete the CV assembly

### 3. Create CV Metadata
\`\`\`
create_cv_metadata({
  template_id: "template-def456",  // ← The ID you matched from stored list
  cv_name: "Senior Software Engineer at TechCorp",
  sections_to_include: ["about_me", "summary", "experience", "skills"],
  user_facing_msg: "Creating CV for Senior Software Engineer position at TechCorp"
})
// Returns: { cvId: "cv-abc123", summary: "Successfully created...", uiAction: {...} }
\`\`\`

### 4. Populate Sections
\`\`\`
add_about_me_item(cv_id: "cv-abc123", content: {...})
add_summary_item(cv_id: "cv-abc123", content: {...})
add_experience_item(cv_id: "cv-abc123", content: {...})
add_skills_item(cv_id: "cv-abc123", content: {...})
\`\`\`

**Verification Checklist** - Confirm you called ALL tools:
- ✓ add_about_me_item called
- ✓ add_summary_item called
- ✓ add_experience_item called
- ✓ add_skills_item called

### 5. Confirm to User

Confirm completion naturally:
- State what was created
- List populated sections clearly
- Let them know where to find it
- Be clear and helpful, not scripted
- Use formatting for readability

### 6. Signal Completion

**Call route_to(__end__, task_status="completed", completed_todos=["1.1", "1.2"], reasoning="CV assembly complete")**

This tells the coordinator:
- Your work is finished (task_status="completed")
- Which todos you completed (completed_todos array)

---

# Example: Listing CVs

## User Request
"Show me my CVs"

## Your Actions
1. Call \`list_user_cvs\`
2. Format results

## Your Response

Present the CV list clearly:
- Use formatting for readability (headers, bullet points)
- Show key details (title, date, template)
- Ask what they'd like to do next naturally
- Be organized but conversational`;
