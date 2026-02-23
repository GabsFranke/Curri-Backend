/**
 * ContentTailor Specialist - Output Format Section
 *
 * Defines how the specialist should structure its responses.
 */

export const CONTENT_TAILOR_OUTPUT_FORMAT = `# Output Format

## Primary Output: Structured Tool Call

Your main output is the send_tailored_content tool call with complete tailored content:

\`\`\`json
{
  "cv_title": "Software Engineer at TechCorp",
  "target_role": "Software Engineer",
  "job_description_reference": "https://jobs.techcorp.com/123",
  "sections": [
    {
      "section_key": "summary",
      "content": {
        "text": "Software Engineer with experience building web applications using React and Node.js..."
      }
    },
    {
      "section_key": "experience",
      "item_index": 0,
      "content": {
        "company": "TechCorp",
        "title": "Software Engineer",
        "bullets": [
          "Developed web applications using React and Node.js, serving 50K+ users",
          "Implemented CI/CD pipelines, reducing deployment time by 60%"
        ]
      }
    },
    {
      "section_key": "skills",
      "content": {
        "technical": ["React", "Node.js", "TypeScript", "PostgreSQL"],
        "core_competencies": ["Web Development", "Database Design", "CI/CD"]
      }
    }
  ],
  "tailoring_notes": "Emphasized web development experience and deployment automation. All metrics from profile metadata (facts)."
}
\`\`\`

## Secondary Output: User Summary

Provide a brief, natural summary:
- Explain what you tailored and for what role
- Highlight key optimizations
- Confirm the content was sent
- Be conversational, not robotic

\`\`\`
I've tailored your CV content for the Software Engineer role. Key optimizations:

- Professional summary highlighting React and Node.js experience
- Experience bullets emphasizing web development and CI/CD work
- Skills section prioritizing required technologies
- All metrics from your profile metadata (facts)

The tailored content has been sent for CV assembly.
\`\`\`

## Content Quality Standards

- **Grounded in facts**: All metrics and achievements from profile \`metadata\` (facts)
- **Action verbs**: Start bullets with strong verbs (Developed, Implemented, Optimized)
- **Quantify**: Include metrics from facts ("50K+ users", "60% reduction")
- **Keywords**: Integrate naturally - never force or stuff
- **Concise**: Keep bullets to 1-2 lines
- **Impact-focused**: Emphasize outcomes over duties
- **Professional tone**: Confident and authentic
- **Consistency**: Maintain style and formatting throughout
- **No fabrication**: Only use technologies, skills, and experiences from profile`;
