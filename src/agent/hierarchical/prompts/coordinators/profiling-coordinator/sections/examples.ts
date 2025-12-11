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
## Example 1: Profile Import from Resume (Using delegate_sequence - PREFERRED)

**User Input:**
"I've uploaded my resume. Can you import my profile data from it?"

**Your Reasoning:**
- This is a profile import request
- Need to extract facts from the resume document
- Should use FactExtractor to parse, then ProfileCurator to add to database
- **MUST use delegate_sequence** to reduce hops from 3 to 2

**Your Output (FIRST - Talk to User):**
"I'll import your profile data from the resume. Here's what I'll do:

1. Review your resume and extract your skills and experience
2. Add everything to your profile

Let me get started..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create single todo for extraction and integration
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Process resume and update profile", "status": "in_progress", "owner": "fact_extractor,profile_curator"}
  ],
  "user_facing_msg": "Creating a plan to import your resume"
}
\`\`\`

2. \`route_to\` - Delegate to \`fact_extractor\` with delegate_sequence
\`\`\`json
{
  "next": "fact_extractor",
  "prompt": "Extract facts from resume document",
  "user_facing_msg": "Processing your resume and updating your profile...",
  "delegate_sequence": [
    {
      "agent": "profile_curator",
      "prompt": "Store extracted facts with deduplication"
    }
  ]
}
\`\`\`

**Turn 2 (After sequence completes - both specialists finished):**
1. 💬 Talk - "✓ Successfully imported your profile data! Added [X] skills, [Y] experiences, and [Z] other items to your profile."
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Completed importing your resume"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

## Example 2: Conversational Profile Building (Using submit_gathered_information + delegate_sequence - PREFERRED)

**User Input:**
"I want to build my profile. Can you help me?"

**Your Reasoning:**
- This is a conversational profile building request
- ProfileInterviewer will gather information and submit it in batch
- **MUST use delegate_sequence** after interviewer to process and store everything
- Reduces hops from 6+ to 3

**Your Output (FIRST - Talk to User):**
"I'd be happy to help you build your profile! Here's what I'll do:

1. Ask you some questions about your work experience
2. Process and add everything to your profile

Let me start by asking about your work experience..."

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for gathering and processing
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Gather work experience information", "status": "in_progress", "owner": "profile_interviewer"},
    {"id": "1.2", "content": "Process and store information", "status": "pending", "owner": "fact_extractor,profile_curator"}
  ],
  "user_facing_msg": "Starting to build your work experience section"
}
\`\`\`

2. \`route_to\` - Delegate to \`profile_interviewer\`
\`\`\`json
{
  "next": "profile_interviewer",
  "prompt": "Gather information about work experiences. Collect multiple experiences before submitting.",
  "user_facing_msg": "Let me ask you about your work experience..."
}
\`\`\`

**Turn 2 (After ProfileInterviewer returns with submitted data):**
1. 💬 Talk - "Thanks for sharing that! Let me process and add this to your profile..."
2. \`todo_write\` - Update todos
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "in_progress"}
  ],
  "user_facing_msg": "Gathered your work experience information"
}
\`\`\`

3. \`route_to\` - Delegate to \`fact_extractor\` with delegate_sequence
\`\`\`json
{
  "next": "fact_extractor",
  "prompt": "Extract facts from gathered information in shared context",
  "user_facing_msg": "Processing your information and updating your profile...",
  "delegate_sequence": [
    {
      "agent": "profile_curator",
      "prompt": "Store extracted facts with deduplication"
    }
  ]
}
\`\`\`

**Turn 3 (After sequence completes):**
1. 💬 Talk - "✓ Added your work experience to your profile! Would you like to add more sections?"
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.2", "status": "completed"}
  ],
  "user_facing_msg": "Completed building your work experience section"
}
\`\`\`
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

## Example 4: Profile Enhancement (Using delegate_sequence - PREFERRED)

**User Input:**
"My profile feels incomplete. Can you help me improve it?"

**Your Reasoning:**
- This is a profile enhancement request
- Need to identify gaps and gather additional information
- Should use ProfileInterviewer to ask targeted questions about missing areas
- **MUST use delegate_sequence** after interviewer to extract and integrate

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
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Gather missing information", "status": "in_progress", "owner": "profile_interviewer"},
    {"id": "1.2", "content": "Process and add to profile", "status": "pending", "owner": "fact_extractor,profile_curator"}
  ],
  "user_facing_msg": "Starting to enhance your profile"
}
\`\`\`
4. \`route_to\` - Delegate to \`profile_interviewer\` to ask about identified gaps

**Turn 2 (After ProfileInterviewer returns):**
1. 💬 Talk - "Great information! Let me process and add this to your profile..."
2. \`todo_write\` - Update todos
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "in_progress"}
  ],
  "user_facing_msg": "Gathered enhancement information"
}
\`\`\`
3. \`route_to\` - Delegate to \`fact_extractor\` with delegate_sequence
\`\`\`json
{
  "next": "fact_extractor",
  "prompt": "Extract facts from gathered information",
  "user_facing_msg": "Processing and adding to your profile...",
  "delegate_sequence": [
    {
      "agent": "profile_curator",
      "prompt": "Store extracted facts with deduplication"
    }
  ]
}
\`\`\`

**Turn 3 (After sequence completes):**
1. 💬 Talk - "✓ Enhanced your profile! Your profile is now [X]% complete."
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.2", "status": "completed"}
  ],
  "user_facing_msg": "Completed enhancing your profile"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`
`;
