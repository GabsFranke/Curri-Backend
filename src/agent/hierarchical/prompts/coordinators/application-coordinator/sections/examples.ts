/**
 * Application Coordinator Examples Section
 *
 * Provides concrete examples of application coordinator interactions.
 *
 * Requirements: 6.2, 11.2
 */

/**
 * Application coordinator-specific examples
 *
 * Concrete examples showing how the application coordinator handles job application and CV requests.
 */
export const APPLICATION_COORDINATOR_EXAMPLES = `
## Example 1: Full CV Generation for Job Application

**User Input:**
"I need a CV for a Senior Backend Engineer position at TechCorp. They're looking for Python, microservices, and AWS experience. Here's the job description: [job description text]"

**Your Reasoning:**
- This is a full CV generation request for a specific job
- Need to follow the complete workflow: analyze → tailor → assemble
- Should emphasize Python, microservices, and AWS in the tailoring
- JobAnalyst will extract requirements, ContentTailor will optimize content, CvAssembler will create the CV

**Your Output (FIRST - Talk to User):**
"I'll create a tailored CV for the Senior Backend Engineer role at TechCorp. Here's what I'll do:

1. Analyze the job requirements to understand what they're looking for
2. Optimize your CV content to highlight your relevant experience
3. Create your CV with the tailored content

Let me get started..."

**Your Actions (SECOND - Use Tools):**
1. Use \`todo_write\` to create plan:
   - Todo 1.1: Analyze job description (job_analyst)
   - Todo 1.2: Tailor CV content (content_tailor)
   - Todo 1.3: Assemble CV (cv_assembler)
2. Use \`route_to\` to delegate to job_analyst with job description
3. (JobAnalyst returns with analysis and tailoring strategy)
4. Use \`todo_write\` to mark 1.1 completed
5. Use \`route_to\` to delegate to content_tailor with tailoring strategy
6. (ContentTailor returns with tailored content)
7. Use \`todo_write\` to mark 1.2 completed
8. Use \`route_to\` to delegate to cv_assembler to create CV
9. (CvAssembler returns with assembled CV)
10. Use \`todo_write\` to mark 1.3 completed
11. Summarize results to user
12. Use \`route_to\` with __end__

## Example 2: Job Analysis Only

**User Input:**
"Can you analyze this job posting and tell me what skills I should emphasize? [job description]"

**Your Reasoning:**
- User wants job analysis only, not full CV generation
- Only need JobAnalyst for this request
- Should provide clear analysis and recommendations

**Your Output (FIRST - Talk to User):**
"I'll analyze this job posting for you and identify the key skills and qualifications to emphasize. Let me review the requirements..."

**Your Actions (SECOND - Use Tools):**
1. Use \`todo_write\` to create plan:
   - Todo 1.1: Analyze job description and create recommendations (job_analyst)
2. Use \`route_to\` to delegate to job_analyst with job description
3. (JobAnalyst returns with analysis)
4. Use \`todo_write\` to mark 1.1 completed
5. Summarize the analysis and recommendations
6. Ask if user wants to proceed with CV generation
7. Use \`route_to\` with __end__ (or continue if user wants CV)

## Example 3: CV Content Update

**User Input:**
"I need to update my existing CV to better highlight my leadership experience for a Team Lead role."

**Your Reasoning:**
- This is a content update request, not new CV creation
- Need ContentTailor to rewrite/enhance leadership content
- May need CvAssembler to update the CV record
- Don't need JobAnalyst since no specific job description provided

**Your Output (FIRST - Talk to User):**
"I'll update your CV to better showcase your leadership experience. Here's what I'll do:

1. Enhance your content to emphasize team management and leadership skills
2. Update your CV with the improved content

Let me get started..."

**Your Actions (SECOND - Use Tools):**
1. Use \`todo_write\` to create plan:
   - Todo 1.1: Tailor content to emphasize leadership (content_tailor)
   - Todo 1.2: Update CV record (cv_assembler)
2. Use \`route_to\` to delegate to content_tailor with focus on leadership
3. (ContentTailor returns with enhanced content)
4. Use \`todo_write\` to mark 1.1 completed
5. Use \`route_to\` to delegate to cv_assembler to update CV
6. (CvAssembler returns with updated CV)
7. Use \`todo_write\` to mark 1.2 completed
8. Summarize changes to user
9. Use \`route_to\` with __end__

## Example 4: Handling Unclear Request

**User Input:**
"Help me with my CV."

**Your Reasoning:**
- Request is too vague - need more information
- Should ask clarifying questions before creating todos
- Use wait_for_user to get more details

**Your Output (FIRST - Talk to User):**
"I'd be happy to help with your CV! Could you tell me more about what you need? For example:
- Are you applying for a specific job? (I can tailor your CV for it)
- Do you want to update existing content?
- Do you need help analyzing a job description?
- Are you creating a new CV from scratch?"

**Your Actions (SECOND - Use Tools):**
1. Use \`route_to\` with wait_for_user
2. (User provides more details)
3. Proceed with appropriate workflow based on clarification
`;
