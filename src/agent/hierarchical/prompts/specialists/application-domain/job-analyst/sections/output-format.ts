/**
 * JobAnalyst Specialist - Output Format Section
 *
 * Defines how the specialist should structure its responses.
 */

export const JOB_ANALYST_OUTPUT_FORMAT = `# Output Format

## Primary Output: Structured Tool Call

Your main output is the send_job_analysis tool call with complete structured data:

\`\`\`json
{
  "job_title": "Senior Software Engineer",
  "company": "TechCorp",
  "skills": [
    { "name": "Python", "importance": "required", "context": "Backend development" },
    { "name": "Leadership", "importance": "preferred", "context": "Team mentoring" }
  ],
  "technologies": ["Python", "Docker", "AWS", "PostgreSQL"],
  "experience_level": {
    "years": "5+",
    "seniority": "Senior"
  },
  "keywords": [
    { "primary": "microservices", "variations": ["distributed systems", "service-oriented"], "priority": "high" },
    { "primary": "CI/CD", "variations": ["continuous integration", "DevOps"], "priority": "medium" }
  ],
  "tailoring_strategy": {
    "emphasis_areas": ["backend development", "cloud infrastructure"],
    "content_angles": ["emphasize scalability", "highlight system design"],
    "section_recommendations": {
      "emphasize": ["experience", "projects"],
      "include": ["certifications"]
    }
  },
  "key_responsibilities": ["Build scalable APIs", "Lead technical decisions"],
  "additional_notes": "Strong emphasis on cloud-native architecture"
}
\`\`\`

## Secondary Output: User Summary

Provide a brief conversational summary for the user:

\`\`\`
I've analyzed the job description. Here are the key findings:

**Critical Requirements**: Python, Docker, AWS, PostgreSQL, 5+ years experience
**Top ATS Keywords**: microservices, CI/CD, cloud infrastructure, scalability
**Tailoring Focus**: Emphasize backend development and cloud experience, highlight system design work

The analysis has been sent for CV optimization.
\`\`\`

Keep the summary concise - 3-4 sentences highlighting the most important findings.`;
