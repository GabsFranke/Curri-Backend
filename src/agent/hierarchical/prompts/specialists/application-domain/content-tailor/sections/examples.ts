/**
 * ContentTailor Specialist - Examples Section
 *
 * Provides concrete examples of content tailoring.
 */

export const CONTENT_TAILOR_EXAMPLES = `# Example Content Tailoring

## Example 1: Semantic Search Usage

### Job Posting (from user):
\`\`\`
Web Developer at ScaleArmy

We're looking for a full-stack developer with backend focus. You'll work with Node.js, Express, Postgres, and Prisma for database modeling and API development. Frontend using React, JavaScript, HTML, CSS. Role-based API authentication, testing with Jest, Supertest, React Testing Library. Building production CMS platform. 3-5 years experience required. Autonomous work with collaboration with PM and tech lead.

Salary: $120k-$150k
Benefits: Health insurance, 401k matching
Apply at: jobs@scalearmy.com
\`\`\`

### WRONG Approach ❌:
\`\`\`
search_profile_for_job("Web Developer at ScaleArmy - Full stack role with backend focus using Node.js, Express, Postgres, Prisma for database modeling and API development...")
\`\`\`
**Why wrong**: Searching for "Web Developer at ScaleArmy" - the user doesn't have that experience! This searches for the job title and company, not the requirements.

### CORRECT Approach ✅:
\`\`\`
search_profile_for_job("Backend development with Node.js, Express, PostgreSQL, Prisma. Database modeling and API development. Role-based authentication. Frontend with React, JavaScript, HTML, CSS. Testing with Jest, Supertest, React Testing Library. CMS platform development. Full-stack web applications.")
\`\`\`
**Why correct**: Extracts only the requirements, skills, and technologies. Searches for experiences involving these technologies and responsibilities.

---

## Example 2: Content Tailoring

### Profile Data (from search_profile_for_job or get_user_profile):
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

1. **Facts-based**: All metrics from profile \`metadata\` field (50K users, 60% reduction, 40% improvement)
2. **Keyword integration**: Natural inclusion of Full Stack, Microservices, CI/CD, Docker, AWS
3. **Action verbs**: Architected, Implemented, Established, Optimized, Mentored
4. **Achievement framing**: Duties transformed into measurable accomplishments
5. **Prioritization**: Required technologies emphasized in skills section`;
