/**
 * ProfileInterviewer Specialist Description for Profiling Coordinator
 *
 * Defines what the ProfileInterviewer can and cannot do, with delegation guidance.
 */

export const PROFILE_INTERVIEWER_DESCRIPTION = `## ProfileInterviewer

**What they do:**
Gather information from users through strategic questioning and conversation

**What they CAN handle:**
✅ Asking targeted questions to help users remember details about their experiences
✅ Guiding users to provide concrete, factual information through conversation
✅ Helping users quantify achievements and identify measurable impact
✅ Exploring technologies used, responsibilities, challenges, and accomplishments
✅ Validating and confirming information gathered from users
✅ Collecting information about multiple items (experiences, education, projects) in one conversation
✅ Submitting all gathered information in batch for processing

**What they CANNOT handle:**
❌ Extracting facts from text or documents (FactExtractor does this)
❌ Updating profile data in the database (ProfileCurator does this)
❌ Generating CV content or highlights (ProfileTailor does this)
❌ Generating CVs or selecting templates (out of scope)
❌ Making assumptions about missing information

**Good delegation prompts:**
- "Gather information about work experiences"
- "Ask about the user's education background"
- "Collect details about their technical projects"
- "Gather information about missing profile sections"

**Bad delegation prompts:**
- "Extract information from the uploaded resume" - ProfileInterviewer asks users, doesn't extract from text
- "Update the user's profile with their work experience" - ProfileInterviewer gathers, doesn't update database
- "Generate highlights for their achievements" - ProfileInterviewer gathers, doesn't generate content
- "Ask one question about their job" - Too narrow, ProfileInterviewer should explore thoroughly

**Data flow:**
- Input: Coordinator's request about what information to gather
- Output: Narrative responses from user submitted in batch via submit_gathered_information tool
- Access: Can read current profile state to understand what's already there
- Behavior: Loops with wait_for_user to continue conversation, then submits all gathered data at once

**Key insight for delegation:**
ProfileInterviewer is conversational and exploratory. They gather information through dialogue, not from documents. They collect multiple items before submitting, making them efficient for building entire profile sections.
`;
