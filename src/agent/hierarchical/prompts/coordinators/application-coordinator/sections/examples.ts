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
## Example 1: Full CV Generation for Job Application

**User Input:**
"I need a CV for a Senior Backend Engineer position at TechCorp. They're looking for Python, microservices, and AWS experience. Here's the job description: [job description text]"

**Your Reasoning:**
- This is a full CV generation request for a specific job
- Need to follow the complete workflow: analyze → tailor → assemble
- Should use JobAnalyst to extract requirements, ContentTailor to optimize content, CvAssembler to create the CV
- This is a multi-step sequential process

**Your Output (FIRST - Talk to User):**
"I'll create a tailored CV for the Senior Backend Engineer role at TechCorp. Here's what I'll do:

1. Analyze the job requirements to understand what they're looking for
2. Optimize your CV content to highlight your relevant experience
3. Create your CV with the tailored content

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for analysis, tailoring, and assembly
2. \`route_to\` - Delegate to \`job_analyst\` with the job description

**Turn 2 (After JobAnalyst returns):**
1. 💬 Talk - "✓ Analyzed the job requirements. Now optimizing your CV content to match what they're looking for..."
2. \`todo_write\` - Update analysis todo to completed
3. \`route_to\` - Delegate to \`content_tailor\` with tailoring strategy

**Turn 3 (After ContentTailor returns):**
1. 💬 Talk - "✓ Optimized your CV content. Now creating your tailored CV..."
2. \`todo_write\` - Update tailoring todo to completed
3. \`route_to\` - Delegate to \`cv_assembler\` to create CV

**Turn 4 (After CvAssembler returns):**
1. 💬 Talk - "✓ Successfully created your tailored CV for the Senior Backend Engineer role! Your CV emphasizes Python, microservices, and AWS experience as requested."
2. \`todo_write\` - Update assembly todo to completed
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

## Example 3: CV Content Update

**User Input:**
"I need to update my existing CV to better highlight my leadership experience for a Team Lead role."

**Your Reasoning:**
- This is a content update request, not new CV creation
- Need ContentTailor to rewrite/enhance leadership content
- Then CvAssembler to update the CV record
- Don't need JobAnalyst since no specific job description provided

**Your Output (FIRST - Talk to User):**
"I'll update your CV to better showcase your leadership experience. Here's what I'll do:

1. Enhance your content to emphasize team management and leadership skills
2. Update your CV with the improved content

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for content enhancement and CV update
2. \`route_to\` - Delegate to \`content_tailor\` with focus on leadership

**Turn 2 (After ContentTailor returns):**
1. 💬 Talk - "✓ Enhanced your content to emphasize leadership. Now updating your CV..."
2. \`todo_write\` - Update tailoring todo to completed
3. \`route_to\` - Delegate to \`cv_assembler\` to update CV

**Turn 3 (After CvAssembler returns):**
1. 💬 Talk - "✓ Updated your CV! Your leadership experience is now better highlighted for Team Lead roles."
2. \`todo_write\` - Mark update completed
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
