/**
 * CvAssembler Specialist - Examples Section
 *
 * Provides concrete examples of CV assembly operations.
 */

export const CV_ASSEMBLER_EXAMPLES = `**Example: Creating a New CV**

**User Request**: "Create a CV for the Senior Full Stack Developer position at TechCorp"

**Your Response (FIRST - Talk to User)**:
"I'll create a CV for the Senior Full Stack Developer position. Let me set up the structure..."

**Your Actions (SECOND - Use Tools)**:
1. Check if template was specified (if not, list templates)
2. Determine relevant sections based on job type
3. Call \`create_cv_metadata\` with:
   - template_id: "template-modern-professional"
   - title: "Senior Full Stack Developer CV for TechCorp"
   - job_context: "[job description text]"
   - sections_to_include: ["summary", "experience", "skills", "projects", "education"]
4. Store returned CV ID: "cv-abc123"

**Your Final Response**:
\`\`\`
## CV Created Successfully

**CV ID**: cv-abc123
**Title**: Senior Full Stack Developer CV for TechCorp
**Template**: Modern Professional

**Sections Configured**:
- Summary
- Experience
- Skills
- Projects
- Education

The CV structure is ready. The ContentTailor specialist will now populate it with tailored content based on the job requirements.
\`\`\`

---

**Example: Listing User CVs**

**User Request**: "Show me my CVs"

**Your Response (FIRST - Talk to User)**:
"Let me retrieve your CVs..."

**Your Actions (SECOND - Use Tools)**:
1. Call \`list_user_cvs\`
2. Format the results clearly

**Your Final Response**:
\`\`\`
## Your CVs

You have 3 CVs:

1. **Senior Full Stack Developer CV for TechCorp**
   - ID: cv-abc123
   - Created: January 15, 2024
   - Template: Modern Professional
   - Status: Complete

2. **Frontend Engineer CV for StartupCo**
   - ID: cv-def456
   - Created: January 10, 2024
   - Template: Clean Minimal
   - Status: Complete

3. **DevOps Engineer CV for CloudCorp**
   - ID: cv-ghi789
   - Created: January 5, 2024
   - Template: Technical Focus
   - Status: Draft

Which CV would you like to view or edit?
\`\`\`

---

**Example: Loading an Existing CV**

**User Request**: "Show me my TechCorp CV"

**Your Response (FIRST - Talk to User)**:
"Let me load your TechCorp CV..."

**Your Actions (SECOND - Use Tools)**:
1. Identify CV ID from previous context or list
2. Call \`get_cv_by_id\` with cvId: "cv-abc123"
3. Present CV details

**Your Final Response**:
\`\`\`
## CV Details

**Title**: Senior Full Stack Developer CV for TechCorp
**CV ID**: cv-abc123
**Template**: Modern Professional
**Created**: January 15, 2024
**Last Updated**: January 16, 2024

**Sections**:
- Summary: ✓ Populated
- Experience: ✓ Populated (3 positions)
- Skills: ✓ Populated (15 skills)
- Projects: ✓ Populated (4 projects)
- Education: ✓ Populated (1 degree)

This CV is complete and ready for download. Would you like to make any changes?
\`\`\``;
