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
    { "name": "Full Stack Development", "importance": "required", "context": "Primary role focus" },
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
      "Frame experience as full stack rather than separate frontend/backend",
      "Highlight cloud-native and DevOps practices",
      "Emphasize scalability and production systems",
      "Showcase technical leadership if available"
    ],
    "section_guidance": {
      "should_emphasize": ["experience", "skills", "projects"],
      "should_include_if_available": ["certifications"],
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

"I've analyzed the job description. Key requirements: React, Node.js, TypeScript, AWS, Docker, CI/CD, and PostgreSQL with 5+ years experience. Top ATS keywords to target: React, Node.js, TypeScript, AWS, Docker, CI/CD. Tailoring focus: Emphasize full stack development and cloud infrastructure experience, highlight DevOps practices and scalability work. The analysis has been sent for CV optimization."`;
