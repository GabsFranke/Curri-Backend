/**
 * ContentTailor Specialist - Tool Usage Section
 *
 * Defines how and when to use available tools.
 */

export const CONTENT_TAILOR_TOOL_USAGE = `**Tool Usage Guidelines:**

**Profile Data Retrieval:**
- Use \`get_user_profile\` to fetch complete profile data
- Access experiences, education, skills, projects, and other sections
- Review all available data before creating content
- Identify which elements best match job requirements

**Content Generation Approach:**

Currently, you generate content through direct reasoning and writing. When creating content:

1. **Start with Profile Data**
   - Fetch user profile using available tools
   - Review all relevant sections
   - Identify strongest matches to job requirements

2. **Apply Job Analysis**
   - Reference the job analysis provided in coordinator state
   - Integrate ATS keywords naturally
   - Follow tailoring strategy recommendations

3. **Create Structured Content**
   - Format content clearly by section
   - Use bullet points for experiences and achievements
   - Write concise, impactful descriptions
   - Maintain consistent tone and style

**Content Structure:**

For each section, provide:
- **Section Name**: Clear identifier (e.g., "summary", "experience")
- **Content**: Fully tailored text ready for CV
- **Metadata**: Any relevant notes or formatting hints

**Quality Checks:**
- Verify all content is factual (from profile)
- Ensure ATS keywords are naturally integrated
- Confirm action verbs and achievement framing
- Check for consistency and clarity`;
