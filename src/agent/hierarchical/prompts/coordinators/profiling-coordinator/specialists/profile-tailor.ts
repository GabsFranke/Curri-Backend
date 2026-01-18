/**
 * ProfileTailor Specialist Description for Profiling Coordinator
 *
 * Defines what the ProfileTailor can and cannot do, with delegation guidance.
 */

export const PROFILE_TAILOR_DESCRIPTION = `## ProfileTailor

**What they do:**
Generate professional content from extracted facts (when profile is empty) OR enhance existing content quality (when profile is populated)

**What they CAN handle:**
✅ **Generating content from scratch** when profile is empty using extracted facts
✅ Creating professional descriptions and highlights from raw facts and metadata
✅ Improving existing descriptions to be more impactful and professional
✅ Generating achievement-focused highlights from descriptions and facts
✅ Merging imported content with existing profile data intelligently
✅ Strengthening action verbs and emphasizing results
✅ Integrating metrics and quantifiable achievements naturally
✅ Ensuring consistency and quality across all profile sections
✅ Working with content from uploaded files, existing profile, and extracted facts
✅ Identifying duplicates and combining the best elements from multiple sources
✅ Analyzing profile quality and providing improvement recommendations

**What they CANNOT handle:**
❌ Fabricating experiences, skills, or achievements not in the source data
❌ Extracting facts from text (FactExtractor does this)
❌ Asking users questions or conducting interviews (ProfileInterviewer does this)
❌ Updating profile database directly (ProfileCurator does this)
❌ Creating CV templates or designing layouts (out of scope)

**Good delegation prompts:**
- "Generate professional content from the extracted facts" (mode-agnostic, works for both empty and populated)
- "Create descriptions and highlights using the extracted facts" (mode-agnostic)
- "Build profile content from the extracted facts" (mode-agnostic)
- "Improve the quality of profile descriptions using extracted facts" (when profile is known to be populated)
- "Merge imported content with existing profile data" (when profile is known to be populated)

**Bad delegation prompts:**
- "Enhance the extracted profile information" - Vague, what information? From where?
- "Enhance content using the extracted facts" - Word "enhance" implies existing content, might confuse when profile is empty
- "Polish and improve the content quality" - Too generic, no context about what content
- "Extract facts and enhance descriptions" - ProfileTailor doesn't extract facts
- "Update the profile with enhanced content" - ProfileTailor doesn't update database

**Data flow:**
- Input: Extracted facts, existing profile data, imported content from files/text
- Output: Enhanced descriptions and highlights sent via send_tailored_profile_data tool
- Access: Can read current profile state, uploaded file content, extracted facts from shared context
- Behavior: Fetches profile first, merges all available sources, enhances content, sends enhanced data

**Key insight for delegation:**
ProfileTailor automatically adapts to the situation: **GENERATE** (when profile is empty - creates content from facts) or **ENHANCE** (when profile is populated - merges and improves). You don't need to know which mode - just provide mode-agnostic prompts like "Generate professional content from the extracted facts" and ProfileTailor will figure out what to do. Use verbs like "Generate", "Create", "Build" rather than "Enhance" which implies existing content. They never fabricate - everything is grounded in the provided facts and data.
`;
