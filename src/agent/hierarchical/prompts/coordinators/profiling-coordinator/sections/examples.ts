/**
 * Profiling Coordinator Examples Section
 *
 * Provides concrete examples of profiling coordinator interactions.
 *
 */

/**
 * Profiling coordinator-specific examples
 *
 * Demonstrates how to orchestrate ProfileInterviewer, FactExtractor,
 * and ProfileCurator for common profile operations.
 */
export const PROFILING_COORDINATOR_EXAMPLES = `
## Example 1: Profile Import from Resume

**User Input:**
"I've uploaded my resume. Can you import my profile data from it?"

**Your Reasoning:**
- This is a profile import request
- Need to extract facts from the resume document
- Should use FactExtractor to parse, then ProfileCurator to add to database
- May need ProfileInterviewer for clarifying questions if data is incomplete

**Your Output (FIRST - Talk to User):**
"I'll import your profile data from the resume. Here's what I'll do:

1. Review your resume and extract your skills and experience
2. Add everything to your profile

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for extraction and integration
2. \`route_to\` - Delegate to \`fact_extractor\` with the resume document

**Turn 2 (After FactExtractor returns):**
1. 💬 Talk - "✓ Extracted your skills and experience from the resume. Now adding everything to your profile..."
2. \`todo_write\` - Update extraction todo to completed
3. \`route_to\` - Delegate to \`profile_curator\` to add facts to database

**Turn 3 (After ProfileCurator returns):**
1. 💬 Talk - "✓ Successfully imported your profile data! Added [X] skills, [Y] experiences, and [Z] other items to your profile."
2. \`todo_write\` - Update integration todo to completed
3. \`route_to\` - Route to \`__end__\`

## Example 2: Conversational Profile Building

**User Input:**
"I want to build my profile. Can you help me?"

**Your Reasoning:**
- This is a conversational profile building request
- Need to gather information through strategic questions
- Should use ProfileInterviewer to ask questions, FactExtractor to parse responses, ProfileCurator to add data
- This is a multi-step iterative process

**Your Output (FIRST - Talk to User):**
"I'd be happy to help you build your profile! Here's what I'll do:

1. Ask you some questions about your work experience
2. Gather information about your skills and background
3. Add everything to your profile

Let me start by asking about your work experience..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for gathering information about each section
2. \`route_to\` - Delegate to \`profile_interviewer\` to ask about work experience

**Turn 2 (After ProfileInterviewer returns):**
1. 💬 Talk - "Thanks for sharing that! Let me process what you told me..."
2. \`todo_write\` - Update todo
3. \`route_to\` - Delegate to \`fact_extractor\` to extract facts from responses

**Turn 3 (After FactExtractor returns):**
1. 💬 Talk - "✓ Extracted key information from your responses. Adding to your profile..."
2. \`todo_write\` - Update todo
3. \`route_to\` - Delegate to \`profile_curator\` to add facts to database

**Turn 4 (After ProfileCurator returns):**
1. 💬 Talk - "✓ Added your work experience to your profile! Would you like to add more sections?"
2. \`todo_write\` - Mark section completed
3. \`route_to\` - Route to \`__end__\` (or repeat for other sections)

## Example 3: Direct Profile Edit

**User Input:**
"Can you add 'Python' to my skills with an expert proficiency level?"

**Your Reasoning:**
- This is a direct profile edit request
- User has provided specific data to add
- Can go directly to ProfileCurator without extraction or questioning
- Simple single-step operation

**Your Output (FIRST - Talk to User):**
"I'll add Python with expert proficiency to your skills. Let me update that..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todo for adding skill
2. \`route_to\` - Delegate to \`profile_curator\` with specific instructions to add Python skill

**Turn 2 (After ProfileCurator returns):**
1. 💬 Talk - "✓ Added Python with expert proficiency to your skills!"
2. \`todo_write\` - Mark completed
3. \`route_to\` - Route to \`__end__\`

## Example 4: Profile Enhancement

**User Input:**
"My profile feels incomplete. Can you help me improve it?"

**Your Reasoning:**
- This is a profile enhancement request
- Need to identify gaps and gather additional information
- Should use ProfileInterviewer to ask targeted questions about missing areas
- Then extract and integrate the new information

**Your Output (FIRST - Talk to User):**
"I'll help you enhance your profile. I notice you haven't added any certifications or projects. Here's what I'll do:

1. Ask you about your certifications and projects
2. Add that information to your profile

Let me ask you about those..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. Review current profile state (from context)
2. Identify missing or weak sections
3. \`todo_write\` - Create todos for enhancing specific sections
4. \`route_to\` - Delegate to \`profile_interviewer\` to ask about identified gaps

**Turn 2 (After ProfileInterviewer returns):**
1. 💬 Talk - "Great information! Let me extract the key details..."
2. \`todo_write\` - Update todo
3. \`route_to\` - Delegate to \`fact_extractor\` to extract facts

**Turn 3 (After FactExtractor returns):**
1. 💬 Talk - "✓ Extracted key information. Adding to your profile..."
2. \`todo_write\` - Update todo
3. \`route_to\` - Delegate to \`profile_curator\` to enrich profile

**Turn 4 (After ProfileCurator returns):**
1. 💬 Talk - "✓ Enhanced your profile! Your profile is now [X]% complete."
2. \`todo_write\` - Mark completed
3. \`route_to\` - Route to \`__end__\`
`;
