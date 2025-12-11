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
"I'll create a tailored CV for the Senior Backend Engineer role at TechCorp. Here's what I'll do:

1. Analyze the job requirements to understand what they're looking for
2. Optimize your CV content to highlight your relevant experience
3. Create your CV with the tailored content

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for complete CV generation
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Analyze job, tailor content, and create CV", "status": "in_progress", "owner": "job_analyst,content_tailor,cv_assembler"}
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
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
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
"I'll analyze this job posting for you and identify the key skills and qualifications to emphasize. Let me review the requirements..."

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
"I'll update your CV to better showcase your leadership experience. Here's what I'll do:

1. Enhance your content to emphasize team management and leadership skills
2. Update your CV with the improved content

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for content enhancement and CV update
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Enhance leadership content and update CV", "status": "in_progress", "owner": "content_tailor,cv_assembler"}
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
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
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
"I'll create a CV using your profile data with the Modern template. Let me assemble that..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todo for CV assembly
2. \`route_to\` - Delegate to \`cv_assembler\` with Modern template specification

**Turn 2 (After CvAssembler returns):**
1. 💬 Talk - "✓ Created your CV with the Modern template!"
2. \`todo_write\` - Mark completed
3. \`route_to\` - Route to \`__end__\`
`;
