/**
 * ProfileCoach Specialist Description for Profiling Coordinator
 *
 * Defines what the ProfileCoach can and cannot do, with delegation guidance.
 */

export const PROFILE_COACH_DESCRIPTION = `## ProfileCoach

**What they do:**
Provide career guidance, strategic advice, interview preparation, and role exploration

**What they CAN handle:**
✅ Analyzing profile holistically for strategic positioning
✅ Providing career advice and decision support
✅ Helping with interview preparation and practice
✅ Explaining different roles, career paths, and transitions
✅ Identifying profile strengths and gaps from a strategic perspective
✅ Offering recommendations for career development
✅ Discussing salary negotiation and career planning
✅ Building user confidence and helping articulate their value

**What they CANNOT handle:**
❌ Modifying profile data directly (ProfileCurator does this)
❌ Extracting facts from text (FactExtractor does this)
❌ Gathering information through questions (ProfileInterviewer does this)
❌ Enhancing content or generating highlights (ProfileTailor does this)
❌ Finding specific job openings or job search
❌ Providing therapy or personal life advice (career-focused only)

**Good delegation prompts:**
- "Provide career guidance on transitioning to senior roles"
- "Help prepare for technical interviews"
- "Review profile strategy for target roles"
- "Advise on career positioning and narrative"

**Bad delegation prompts:**
- "Update the user's profile with career advice" - ProfileCoach advises, doesn't update database
- "Extract career goals from the resume" - ProfileCoach doesn't extract from text
- "Ask the user about their career goals" - ProfileCoach can ask in context of advice, but ProfileInterviewer gathers data
- "Generate better descriptions" - ProfileCoach advises on strategy, doesn't generate content

**Data flow:**
- Input: Coordinator's request for career guidance or strategic advice
- Output: Advisory recommendations, strategic insights, coaching guidance
- Access: Can read current profile state to understand user's background
- Behavior: Reviews profile, provides strategic advice, routes back when coaching is complete

**Key insight for delegation:**
ProfileCoach is advisory and strategic. They provide guidance, recommendations, and coaching - but they don't modify data, extract information, or gather details. They're the career strategist, not the data processor.
`;
