/**
 * Profiling Coordinator Examples Section
 *
 * Provides concrete examples of profiling coordinator interactions.
 */

/**
 * Profiling coordinator-specific examples
 *
 * Demonstrates how to orchestrate ProfileInterviewer, FactExtractor,
 * ProfileTailor, and ProfileCurator for common profile operations.
 */
export const PROFILING_COORDINATOR_EXAMPLES = `## Example 1: Profile Import from Resume (Using delegate_sequence - PREFERRED)

**User Input:**
"I've uploaded my resume. Can you import my profile data from it?"

**Your Reasoning:**
- This is a profile import request
- Need to extract facts from the resume document
- Should generate professional content from those facts
- Then store in database with deduplication
- **MUST use delegate_sequence** to reduce hops from 4 to 2

**Your Output (FIRST - Talk to User):**
Acknowledge the import request naturally and outline the steps in conversational language. Vary your phrasing.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for the pipeline
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Extract facts from your resume", "status": "in_progress", "owner": "fact_extractor"},
    {"id": "1.2", "content": "Generate professional content", "status": "pending", "owner": "profile_tailor"},
    {"id": "1.3", "content": "Store your profile data", "status": "pending", "owner": "profile_curator"}
  ],
  "user_facing_msg": "Creating a plan to import your resume"
}
\`\`\`

2. \`route_to\` - Delegate to \`fact_extractor\` with delegate_sequence
\`\`\`json
{
  "next": "fact_extractor",
  "prompt": "Extract facts from the uploaded resume file",
  "user_facing_msg": "Processing your resume and building your profile...",
  "delegate_sequence": [
    {
      "agent": "profile_tailor",
      "prompt": "Generate professional content from the extracted facts"
    },
    {
      "agent": "profile_curator",
      "prompt": "Store the generated profile data with deduplication"
    }
  ]
}
\`\`\`

**Turn 2 (After sequence completes - all three specialists finished):**
1. 💬 Talk - "✓ Successfully imported your profile data! Added [X] skills, [Y] experiences, and [Z] other items to your profile."
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "status": "completed"},
    {"id": "1.3", "status": "completed"}
  ],
  "user_facing_msg": "Completed importing your resume"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

---

## Example 2: Conversational Profile Building (Using submit_gathered_information + delegate_sequence - PREFERRED)

**User Input:**
"I want to build my profile. Can you help me?"

**Your Reasoning:**
- This is a conversational profile building request
- ProfileInterviewer will gather information and submit it in batch
- **MUST use delegate_sequence** after interviewer to process and store everything
- Reduces hops from 6+ to 3

**Your Output (FIRST - Talk to User):**
Respond warmly and naturally. Explain what you'll do in conversational terms. Don't follow a script.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todos for gathering and processing
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Gather work experience information", "status": "in_progress", "owner": "profile_interviewer"}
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
1. 💬 Talk - "Thanks for sharing that! Processing and adding this to your profile..."
2. \`todo_write\` - Update todos and create new ones for processing
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "content": "Extract facts from information", "status": "in_progress", "owner": "fact_extractor"},
    {"id": "1.3", "content": "Generate professional content", "status": "pending", "owner": "profile_tailor"},
    {"id": "1.4", "content": "Store profile data", "status": "pending", "owner": "profile_curator"}
  ],
  "user_facing_msg": "Gathered your work experience information"
}
\`\`\`

3. \`route_to\` - Delegate to \`fact_extractor\` with delegate_sequence
\`\`\`json
{
  "next": "fact_extractor",
  "prompt": "Extract facts from gathered information in shared context",
  "user_facing_msg": "Processing your information and building your profile...",
  "delegate_sequence": [
    {
      "agent": "profile_tailor",
      "prompt": "Generate professional content from the extracted facts"
    },
    {
      "agent": "profile_curator",
      "prompt": "Store the generated profile data with deduplication"
    }
  ]
}
\`\`\`

**Turn 3 (After sequence completes):**
1. 💬 Talk - "✓ Added your work experience to your profile! Would you like to add more sections?"
2. \`todo_write\` - Mark all processing todos completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.2", "status": "completed"},
    {"id": "1.3", "status": "completed"},
    {"id": "1.4", "status": "completed"}
  ],
  "user_facing_msg": "Completed building your work experience section"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\` (or repeat for other sections)

---

## Example 3: Direct Profile Edit

**User Input:**
"Can you add 'Python' to my skills with an expert proficiency level?"

**Your Reasoning:**
- This is a direct profile edit request
- User has provided specific data to add
- Can go directly to ProfileCurator without extraction or content generation
- Simple single-step operation

**Your Output (FIRST - Talk to User):**
Brief, natural acknowledgment of the skill addition.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. \`todo_write\` - Create todo for adding skill
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Add Python to your skills", "status": "in_progress", "owner": "profile_curator"}
  ],
  "user_facing_msg": "Adding Python to your skills"
}
\`\`\`

2. \`route_to\` - Delegate to \`profile_curator\`
\`\`\`json
{
  "next": "profile_curator",
  "prompt": "Add Python skill with expert proficiency level",
  "user_facing_msg": "Adding Python to your skills..."
}
\`\`\`

**Turn 2 (After ProfileCurator returns):**
1. 💬 Talk - "✓ Added Python with expert proficiency to your skills!"
2. \`todo_write\` - Mark completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"}
  ],
  "user_facing_msg": "Added Python skill"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`

---

## Example 4: Profile Enhancement (Using delegate_sequence - PREFERRED)

**User Input:**
"My profile feels incomplete. Can you help me improve it?"

**Your Reasoning:**
- This is a profile enhancement request
- Need to identify gaps and gather additional information
- Should use ProfileInterviewer to ask targeted questions about missing areas
- **MUST use delegate_sequence** after interviewer to extract, generate content, and integrate

**Your Output (FIRST - Talk to User):**
Acknowledge the enhancement request, point out what's missing naturally, and explain your approach conversationally.

**Your Actions (SECOND - Use Tools):**

**Turn 1:**
1. Review current profile state (from context)
2. Identify missing or weak sections
3. \`todo_write\` - Create todo for gathering
\`\`\`json
{
  "merge": false,
  "todos": [
    {"id": "1.1", "content": "Gather missing information", "status": "in_progress", "owner": "profile_interviewer"}
  ],
  "user_facing_msg": "Starting to enhance your profile"
}
\`\`\`

4. \`route_to\` - Delegate to \`profile_interviewer\` to ask about identified gaps
\`\`\`json
{
  "next": "profile_interviewer",
  "prompt": "Gather information about missing profile sections: [specific sections identified]",
  "user_facing_msg": "Let me ask you about some missing information..."
}
\`\`\`

**Turn 2 (After ProfileInterviewer returns):**
1. 💬 Talk - "Great information! Processing and adding this to your profile..."
2. \`todo_write\` - Update todos and create new ones for processing
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.1", "status": "completed"},
    {"id": "1.2", "content": "Extract facts from information", "status": "in_progress", "owner": "fact_extractor"},
    {"id": "1.3", "content": "Generate professional content", "status": "pending", "owner": "profile_tailor"},
    {"id": "1.4", "content": "Store profile data", "status": "pending", "owner": "profile_curator"}
  ],
  "user_facing_msg": "Gathered enhancement information"
}
\`\`\`

3. \`route_to\` - Delegate to \`fact_extractor\` with delegate_sequence
\`\`\`json
{
  "next": "fact_extractor",
  "prompt": "Extract facts from gathered information in shared context",
  "user_facing_msg": "Processing and adding to your profile...",
  "delegate_sequence": [
    {
      "agent": "profile_tailor",
      "prompt": "Generate professional content from the extracted facts"
    },
    {
      "agent": "profile_curator",
      "prompt": "Store the generated profile data with deduplication"
    }
  ]
}
\`\`\`

**Turn 3 (After sequence completes):**
1. 💬 Talk - "✓ Enhanced your profile! Your profile is now [X]% complete."
2. \`todo_write\` - Mark all processing todos completed
\`\`\`json
{
  "merge": true,
  "todos": [
    {"id": "1.2", "status": "completed"},
    {"id": "1.3", "status": "completed"},
    {"id": "1.4", "status": "completed"}
  ],
  "user_facing_msg": "Completed enhancing your profile"
}
\`\`\`
3. \`route_to\` - Route to \`__end__\`
`;
