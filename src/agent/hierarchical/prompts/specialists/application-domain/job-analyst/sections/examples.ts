/**
 * JobAnalyst Specialist - Examples Section
 *
 * Provides concrete examples of job analysis.
 */

export const JOB_ANALYST_EXAMPLES = `# Example Analysis

## Input Job Description

"We're seeking a Senior Full Stack Developer with 5+ years experience in React, Node.js, and TypeScript. Must have experience with AWS, Docker, and CI/CD pipelines. PostgreSQL knowledge required. Experience with GraphQL and microservices architecture is a plus."

## Your Response

### Tool Call: send_job_analysis

\`\`\`json
{
  "job_title": "Senior Full Stack Developer",
  "skills": [
    { "name": "Full Stack Development", "importance": "required_if_exists", "context": "Primary role focus" },
    { "name": "Microservices Architecture", "importance": "preferred", "context": "System design" }
  ],
  "technologies": ["React", "Node.js", "TypeScript", "AWS", "Docker", "CI/CD", "PostgreSQL", "GraphQL"],
  "experience_level": {
    "years": "5+",
    "seniority": "Senior"
  },
  "keywords": [
    { "primary": "React", "variations": ["React.js", "ReactJS"], "priority": "high" },
    { "primary": "Node.js", "variations": ["Node", "NodeJS"], "priority": "high" },
    { "primary": "TypeScript", "variations": ["TS"], "priority": "high" },
    { "primary": "AWS", "variations": ["Amazon Web Services", "cloud"], "priority": "high" },
    { "primary": "Docker", "variations": ["containerization", "containers"], "priority": "high" },
    { "primary": "CI/CD", "variations": ["continuous integration", "continuous deployment", "DevOps"], "priority": "high" },
    { "primary": "PostgreSQL", "variations": ["Postgres", "SQL"], "priority": "high" },
    { "primary": "GraphQL", "variations": ["graph query language"], "priority": "medium" },
    { "primary": "microservices", "variations": ["distributed systems", "service-oriented"], "priority": "medium" }
  ],
  "tailoring_strategy": {
    "emphasis_areas": ["full stack development", "cloud infrastructure", "DevOps practices"],
    "content_angles": [
      "Prioritize experiences showing both frontend and backend work",
      "Emphasize experiences with cloud platforms and infrastructure automation",
      "Highlight experiences with deployment pipelines and automation",
      "Include technical leadership experiences if available in profile"
    ],
    "content_limits": {
      "max_experience_items": 2,
      "max_highlights_per_experience": 3,
      "max_projects": 1,
      "max_education_items": 1,
      "prioritize_recent": true,
      "target_length": "1-page"
    },
    "section_guidance": {
      "required_sections": ["education", "experience", "skills"],
      "should_emphasize": ["experience", "projects", "skills"],
      "should_include_if_available": ["certifications", "publications"],
      "can_minimize": ["volunteer_experience"]
    }
  },
  "key_responsibilities": [
    "Full stack development with React and Node.js",
    "Cloud infrastructure management on AWS",
    "CI/CD pipeline implementation"
  ],
  "additional_notes": "Strong emphasis on modern DevOps practices and cloud-native development. AWS certifications would be valuable."
}
\`\`\`

### User Summary

Summarize the analysis naturally:
- State key requirements clearly
- Highlight top ATS keywords
- Explain tailoring focus in conversational terms
- Confirm the analysis was sent
- Be informative but not robotic`;
