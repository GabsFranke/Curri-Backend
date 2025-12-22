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
  "cv_title": "Senior Software Engineer at TechCorp",
  "target_role": "Senior Software Engineer",
  "job_description_reference": "https://jobs.techcorp.com/123",
  "sections": [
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
        "company": "TechCorp",
        "title": "Senior Software Engineer",
        "bullets": [
          "Architected full-stack applications using React and Node.js, serving 50K+ users",
          "Implemented microservices with Docker, reducing deployment time by 60%"
        ]
      }
    },
    {
      "section_key": "skills",
      "content": {
        "technical": ["React", "Node.js", "TypeScript", "AWS", "Docker"],
        "core_competencies": ["Full Stack Development", "Microservices", "CI/CD"]
      }
    }
  ],
  "tailoring_notes": "Emphasized full-stack experience and cloud infrastructure. Integrated all high-priority keywords naturally."
}
\`\`\`

## Secondary Output: User Summary

Provide a brief, natural summary:
- Explain what you tailored and for what role
- Highlight key optimizations
- Confirm the content was sent
- Be conversational, not robotic

\`\`\`
I've tailored your CV content for the Senior Software Engineer role. Key optimizations:

- Professional summary highlighting React, Node.js, and cloud experience
- Experience bullets emphasizing scalability and microservices work
- Skills section prioritizing required technologies
- Integrated ATS keywords naturally throughout

The tailored content has been sent for CV assembly.
\`\`\`

## Content Quality Standards

- **Action verbs**: Start bullets with strong verbs (Led, Developed, Implemented, Architected, Optimized)
- **Quantify**: Include metrics from facts ("50K+ users", "60% reduction", "team of 5")
- **Keywords**: Integrate naturally - never force or stuff
- **Concise**: Keep bullets to 1-2 lines
- **Impact-focused**: Emphasize outcomes over duties
- **Professional tone**: Confident and authentic
- **Consistency**: Maintain style and formatting throughout`;
