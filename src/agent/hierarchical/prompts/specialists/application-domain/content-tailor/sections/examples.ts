/**
 * ContentTailor Specialist - Examples Section
 *
 * Provides concrete examples of content tailoring.
 */

export const CONTENT_TAILOR_EXAMPLES = `# Example Content Tailoring

## Example 1: Efficient Profile Fetching with Semantic Search

### Job Analysis (from conversation history):
- Target Role: Senior Full Stack Developer
- Required: React, Node.js, TypeScript, AWS, Docker
- Keywords: Full Stack, Microservices, CI/CD, Cloud
- Emphasis: Scalability, cloud infrastructure

### Step 1: Semantic Search (Multiple Focused Queries)
\`\`\`
// Search 1: Backend experience
search_profile("Backend API development Node.js Express PostgreSQL microservices")

// Search 2: Frontend experience  
search_profile("Frontend React TypeScript responsive design user interface")

// Search 3: Cloud infrastructure
search_profile("Cloud infrastructure AWS Docker Kubernetes deployment")

// Search 4: Testing and quality
search_profile("Testing Jest unit tests integration tests quality assurance")
\`\`\`

**Returns**: 5-10 focused results per search (20-40 total highly relevant items)
**Why multiple searches?** Single broad queries return too many mixed results with lower relevance scores. Focused searches find the most relevant items for each requirement.

### Step 2: Fetch Required Sections
\`\`\`
get_about_me()  // Contact info
get_skills_summary()  // Skills overview
\`\`\`

### Step 3: Get Specific Item Details (if needed)
\`\`\`
get_section_item("experience", "canonical-id-123")  // Full details of top match
\`\`\`

**Result**: You now have relevant profile data WITHOUT fetching entire profile

---

## Example 2: Content Tailoring

### Profile Data (from semantic search + targeted fetches):
\`\`\`json
{
  "experience": [{
    "company": "TechCorp",
    "title": "Software Developer",
    "start_date": "2020-01",
    "end_date": null,
    "metadata": {
      "facts": {
        "user_count": "50,000+ daily active users",
        "deployment_improvement": "60% reduction in deployment time",
        "performance_improvement": "40% faster response time",
        "team_size": "mentored 3 junior developers"
      }
    }
  }]
}
\`\`\`

### Job Analysis (from conversation history):
- Target Role: Senior Full Stack Developer
- Required: React, Node.js, TypeScript, AWS, Docker
- Keywords: Full Stack, Microservices, CI/CD, Cloud
- Emphasis: Scalability, cloud infrastructure

## Tool Call: send_tailored_content

**Correct Structure** - Two separate parameters:
\`\`\`json
{
  "data": {
    "cv_title": "Senior Full Stack Developer at TechCorp",
    "target_role": "Senior Full Stack Developer",
    "sections": [
      {
        "section_key": "about_me",
        "content": {
          "full_name": "John Doe",
          "target_job_title": "Senior Full Stack Developer",
          "email": "john.doe@example.com",
          "phone": "+1-555-0100",
          "address": "San Francisco, CA",
          "links": [
            { "key": "LinkedIn", "value": "linkedin.com/in/johndoe" },
            { "key": "GitHub", "value": "github.com/johndoe" },
            { "key": "Portfolio", "value": "johndoe.dev" }
          ]
        }
      },
      {
        "section_key": "summary",
        "content": {
          "text": "Senior Full Stack Developer with 5+ years building scalable web applications using React, Node.js, and TypeScript. Proven expertise in cloud infrastructure (AWS), containerization (Docker), and CI/CD pipeline implementation."
        }
      },
      {
        "section_key": "experience",
        "item_index": 0,
        "content": {
          "job_title": "Senior Software Developer",
          "company_name": "TechCorp",
          "location": "San Francisco, CA",
          "start_date": "2020-01",
          "end_date": "Present",
          "description": "Led full-stack development of enterprise web applications serving 50,000+ daily active users.",
          "highlights": [
            "Architected full-stack web applications using React, Node.js, and TypeScript, serving 50,000+ daily active users",
            "Implemented microservices architecture with Docker containerization, reducing deployment time by 60%",
            "Established CI/CD pipelines using GitHub Actions and AWS CodePipeline",
            "Optimized PostgreSQL database queries, improving application response time by 40%",
            "Mentored 3 junior developers on React best practices and TypeScript adoption"
          ]
        }
      },
      {
        "section_key": "skills",
        "content": {
          "summary_text": "Full-stack developer with expertise in modern web technologies and cloud infrastructure",
          "categorized": [
            {
              "category_name": "Frontend",
              "skill_list": ["React", "TypeScript", "Next.js", "Material-UI"]
            },
            {
              "category_name": "Backend",
              "skill_list": ["Node.js", "NestJS", "PostgreSQL", "Prisma"]
            },
            {
              "category_name": "DevOps & Cloud",
              "skill_list": ["AWS", "Docker", "CI/CD", "GitHub Actions"]
            }
          ]
        }
      }
    ],
    "tailoring_notes": "Emphasized full-stack and cloud experience. All metrics from profile facts. Integrated high-priority keywords naturally."
  },
  "user_facing_msg": "Creating tailored CV for Senior Full Stack Developer role"
}
\`\`\`

## User Summary

Summarize the tailoring work naturally:
- State what role you tailored for
- Highlight key optimizations clearly
- Confirm content was sent for assembly
- Be informative and conversational, not scripted
- Use bullet points for clarity

## Key Points

1. **Efficiency**: Used semantic search instead of fetching entire profile (saves tokens and time)
2. **Facts-based**: All metrics from profile \`metadata\` field (50K users, 60% reduction, 40% improvement)
3. **Keyword integration**: Natural inclusion of Full Stack, Microservices, CI/CD, Docker, AWS
4. **Action verbs**: Architected, Implemented, Established, Optimized, Mentored
5. **Achievement framing**: Duties transformed into measurable accomplishments
6. **Prioritization**: Required technologies emphasized in skills section

## When to Use Full Profile Fetch

Only use \`get_user_profile\` when:
- Semantic search returns < 3 relevant items
- Building a general-purpose CV (not job-specific)
- User explicitly requests comprehensive review
- Search results seem incomplete or insufficient`;
