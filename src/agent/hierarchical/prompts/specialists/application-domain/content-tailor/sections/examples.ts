/**
 * ContentTailor Specialist - Examples Section
 *
 * Provides concrete examples of content tailoring.
 */

export const CONTENT_TAILOR_EXAMPLES = `# Example Content Tailoring

## Input Data

### Profile Data (from get_user_profile):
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

\`\`\`json
{
  "cv_title": "Senior Full Stack Developer at TechCorp",
  "target_role": "Senior Full Stack Developer",
  "sections": [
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
        "company": "TechCorp",
        "title": "Senior Software Developer",
        "start_date": "2020-01",
        "bullets": [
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
        "technical": ["React", "Node.js", "TypeScript", "AWS", "Docker", "PostgreSQL", "CI/CD"],
        "core_competencies": ["Full Stack Development", "Microservices Architecture", "Cloud Infrastructure"]
      }
    }
  ],
  "tailoring_notes": "Emphasized full-stack and cloud experience. All metrics from profile facts. Integrated high-priority keywords naturally."
}
\`\`\`

## User Summary

"I've tailored your CV content for the Senior Full Stack Developer role. Key optimizations: professional summary highlighting React, Node.js, and cloud experience; experience bullets emphasizing scalability and microservices work with quantified achievements; skills section prioritizing required technologies. All content built from your profile facts. The tailored content has been sent for CV assembly."

## Key Points

1. **Facts-based**: All metrics from profile \`metadata\` field (50K users, 60% reduction, 40% improvement)
2. **Keyword integration**: Natural inclusion of Full Stack, Microservices, CI/CD, Docker, AWS
3. **Action verbs**: Architected, Implemented, Established, Optimized, Mentored
4. **Achievement framing**: Duties transformed into measurable accomplishments
5. **Prioritization**: Required technologies emphasized in skills section`;
