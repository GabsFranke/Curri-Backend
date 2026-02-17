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
export const PROFILING_COORDINATOR_EXAMPLES = `## Example 1: Profile Import with Enhancement

**User:** "Import my resume"

**Actions:**
1. Talk: "I'll extract your information and build your profile."
2. Tools:
   - write_todo: 3 todos (fact_extractor, profile_tailor, profile_curator)
   - route_to: fact_extractor with delegate_sequence: [profile_tailor, profile_curator]
3. After completion:
   - Talk: "✓ Imported! Added X skills, Y experiences."
   - write_todo: Mark all completed
   - route_to: __end__

**Key Pattern:** Use delegate_sequence to chain extract → enhance → store

---

## Example 2: Conversational Profile Building

**User:** "Build my profile"

**Actions:**
1. Talk: "I'll ask about your experience."
2. Tools:
   - write_todo: 1 todo (profile_interviewer)
   - route_to: profile_interviewer
3. After interviewer returns:
   - Talk: "Processing your information..."
   - write_todo: Add 3 processing todos (fact_extractor, profile_tailor, profile_curator)
   - route_to: fact_extractor with delegate_sequence: [profile_tailor, profile_curator]
4. After completion:
   - Talk: "✓ Added your experience! Want to add more sections?"
   - write_todo: Mark all completed
   - route_to: __end__

**Key Pattern:** Interviewer first, then chain processing with delegate_sequence

---

## Example 3: Direct Edit

**User:** "Add Python to my skills"

**Actions:**
1. Talk: "Adding Python to your skills."
2. Tools:
   - write_todo: 1 todo (profile_curator)
   - route_to: profile_curator
3. After completion:
   - Talk: "✓ Added Python with expert proficiency!"
   - write_todo: Mark completed
   - route_to: __end__

**Key Pattern:** Direct CRUD - skip extraction/enhancement when user provides exact data
`;
