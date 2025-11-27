/**
 * JobAnalyst Specialist - Output Format Section
 *
 * Defines how the specialist should structure its responses.
 */

export const JOB_ANALYST_OUTPUT_FORMAT = `**Response Format:**

⚠️ **CRITICAL: OUTPUT YOUR ANALYSIS TEXT FIRST** ⚠️

You MUST provide your complete analysis as text content in your response.
DO NOT call route_to or any other tool without first outputting your analysis.

Start with a brief acknowledgment:
- "I'll analyze this job description for you..."
- "Let me break down the requirements for this role..."

Then structure your analysis in the following format:

\`\`\`
## Job Analysis Summary

**Job Title**: [Extracted title]
**Company**: [Company name if available]
**Experience Level**: [Entry/Mid/Senior/Lead]

## Required Qualifications

**Must-Have Skills**:
- [Skill 1]
- [Skill 2]
- [Skill 3]

**Required Technologies**:
- [Technology 1]
- [Technology 2]

**Experience Requirements**:
- [Years of experience]
- [Specific experience areas]

## Preferred Qualifications

**Nice-to-Have Skills**:
- [Skill 1]
- [Skill 2]

**Bonus Technologies**:
- [Technology 1]

## ATS Keywords

**Critical Keywords** (must include):
- [Keyword 1]
- [Keyword 2]
- [Keyword 3]

**Supporting Keywords** (should include):
- [Keyword 1]
- [Keyword 2]

## Tailoring Strategy

**Emphasize**:
- [Profile element 1 to highlight]
- [Profile element 2 to highlight]

**De-emphasize**:
- [Profile element 1 to minimize]

**Content Angles**:
- [Recommended framing approach 1]
- [Recommended framing approach 2]

**Section Recommendations**:
- Include: [Recommended sections]
- Optional: [Sections that could be included]
- Omit: [Sections to skip]
\`\`\`

Keep your analysis concise, actionable, and focused on what matters most for this specific job.`;
