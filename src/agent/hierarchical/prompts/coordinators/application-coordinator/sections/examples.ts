/**
 * Application Coordinator Examples Section
 *
 * Provides concrete examples of application coordinator interactions.
 *
 */

/**
 * Application coordinator-specific examples
 *
 * Demonstrates how to orchestrate JobAnalyst, ContentTailor,
 * and CvAssembler for common CV and job application operations.
 */
export const APPLICATION_COORDINATOR_EXAMPLES = `
## Example 1: Full CV Generation for Job Application (Using delegate_sequence - PREFERRED)

**User Input:**
"I need a CV for a Senior Backend Engineer position at TechCorp. They're looking for Python, microservices, and AWS experience. Here's the job description: [job description text]"

**Your Reasoning:**
- This is a full CV generation request for a specific job
- Need to follow the complete workflow: analyze → tailor → assemble
- **MUST use delegate_sequence** to chain all three specialists
- Reduces hops from 4 to 2

**Your Output (FIRST - Talk to User):**
Acknowledge the request naturally and outline the plan in your own words. Be conversational, not scripted. Vary your language based on the specific request.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create separate todos for each specialist
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Analyze job requirements", "status": "in_progress", "owner": "job_analyst"},
    {"id": "1.2", "content": "Tailor content to match job", "status": "pending", "owner": "content_tailor"},
    {"id": "1.3", "content": "Create CV with tailored content", "status": "pending", "owner": "cv_assembler"}
  ],
  "user_facing_msg": "Creating your tailored CV for Senior Backend Engineer"
}
\`\`\`

2. \`route_to\` - Delegate to \`job_analyst\` with delegate_sequence
\`\`\`json
{
  "next": "job_analyst",
  "prompt": "Analyze job description for Senior Backend Engineer at TechCorp",
  "user_facing_msg": "Analyzing job requirements, tailoring content, and creating your CV...",
  "delegate_sequence": [
    {
      "agent": "content_tailor",
      "prompt": "Tailor CV content based on job analysis"
    },
    {
      "agent": "cv_assembler",
      "prompt": "Create CV with tailored content"
    }
  ]
}
\`\`\`

**Turn 2 (After sequence completes - all three specialists finished):**
1. 💬 Talk - "✓ Successfully created your tailored CV for the Senior Backend Engineer role! Your CV emphasizes Python, microservices, and AWS experience as requested."
2. \`todo_write\` - Mark all todos completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "completed"},
    {"id": "1.3", "status": "completed"}
  ],
  "user_facing_msg": "Completed creating your tailored CV"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 2: Job Analysis Only

**User Input:**
"Can you analyze this job posting and tell me what skills I should emphasize? [job description]"

**Your Reasoning:**
- User wants job analysis only, not full CV generation
- Only need JobAnalyst for this request
- Should provide clear analysis and recommendations
- Simple single-step operation

**Your Output (FIRST - Talk to User):**
Briefly acknowledge what you're doing. Keep it natural and concise.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todo for job analysis
2. \`route_to\` - Delegate to \`job_analyst\` with job description

**Turn 2 (After JobAnalyst returns):**
1. 💬 Talk - "✓ Analyzed the job posting! Here are the key skills to emphasize: [summary]. Would you like me to create a tailored CV for this role?"
2. \`todo_write\` - Mark analysis completed
3. \`route_to\` - Route to \`__end__\`

## Example 3: CV Content Update (Using delegate_sequence - PREFERRED)

**User Input:**
"I need to update my existing CV to better highlight my leadership experience for a Team Lead role."

**Your Reasoning:**
- This is a content update request, not new CV creation
- Need ContentTailor to rewrite/enhance leadership content
- Then CvAssembler to update the CV record
- **MUST use delegate_sequence** to reduce hops from 3 to 2
- Don't need JobAnalyst since no specific job description provided

**Your Output (FIRST - Talk to User):**
Acknowledge the update request naturally and briefly outline what you'll do. Don't use a template.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create separate todos for each specialist
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Enhance leadership content", "status": "in_progress", "owner": "content_tailor"},
    {"id": "1.2", "content": "Update CV with enhanced content", "status": "pending", "owner": "cv_assembler"}
  ],
  "user_facing_msg": "Updating your CV to highlight leadership"
}
\`\`\`

2. \`route_to\` - Delegate to \`content_tailor\` with delegate_sequence
\`\`\`json
{
  "next": "content_tailor",
  "prompt": "Enhance content to emphasize team management and leadership skills for Team Lead role",
  "user_facing_msg": "Enhancing your content and updating your CV...",
  "delegate_sequence": [
    {
      "agent": "cv_assembler",
      "prompt": "Update CV with enhanced leadership content"
    }
  ]
}
\`\`\`

**Turn 2 (After sequence completes):**
1. 💬 Talk - "✓ Updated your CV! Your leadership experience is now better highlighted for Team Lead roles."
2. \`todo_write\` - Mark both todos completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "completed"}
  ],
  "user_facing_msg": "Completed updating your CV"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 4: Direct CV Assembly

**User Input:**
"Can you create a CV using my profile data with the Modern template?"

**Your Reasoning:**
- This is a direct CV assembly request
- User has provided specific template preference
- Can go directly to CvAssembler without analysis or tailoring
- Simple single-step operation

**Your Output (FIRST - Talk to User):**
Brief, natural acknowledgment of the CV creation request.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todo for CV assembly
2. \`route_to\` - Delegate to \`cv_assembler\` with Modern template specification

**Turn 2 (After CvAssembler returns):**
1. 💬 Talk - "✓ Created your CV with the Modern template!"
2. \`todo_write\` - Mark completed
3. \`route_to\` - Route to \`__end__\`
`;
