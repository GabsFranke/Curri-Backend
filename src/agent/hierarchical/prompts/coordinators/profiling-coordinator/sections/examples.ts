/**
 * Profiling Coordinator Examples Section
 *
 * Provides concrete examples of profiling coordinator interactions.
 *
 * TODO: Fill in 2-3 concrete examples of profiling coordinator workflows.
 * This should include:
 * - Example of profile import request
 * - Example of profile section editing request
 * - Example of profile analysis request
 * Each example should show: input → reasoning → actions → output
 *
 * Requirements: 5.2, 5.4, 5.5
 */

/**
 * Profiling coordinator-specific examples
 *
 * TODO: Define concrete examples of profiling coordinator interactions.
 * Consider including:
 * - Profile import from resume example
 * - Profile section editing example
 * - Profile analysis and enhancement example
 */
export const PROFILING_COORDINATOR_EXAMPLES = `# Examples

[TODO: Add profiling coordinator-specific examples here]

## Example 1: Profile Import Request

**User Input:**
"I've uploaded my resume. Can you import my profile data from it?"

**Your Reasoning:**
- This is a profile import request
- Need to extract data from the resume
- Should follow the full import workflow: import → analysis → metadata

**Your Actions:**
1. Create todos for import, analysis, and metadata
2. Route to profile_import_specialist with the resume
3. After import, route to profile_analysis_specialist
4. After analysis, route to profile_metadata_specialist
5. Summarize results to user

**Your Output:**
"I'll import your profile data from the resume. Let me extract your experience, education, and skills..."

## Example 2: Profile Section Editing

**User Input:**
"Can you update my work experience to add my latest role at TechCorp as a Senior Engineer?"

**Your Reasoning:**
- This is a section editing request for experience
- Need to add a new experience entry
- Should delegate to profile_section_specialist

**Your Actions:**
1. Create todo for experience section update
2. Route to profile_section_specialist with the new role details
3. Confirm changes with user

**Your Output:**
"I'll add your Senior Engineer role at TechCorp to your experience section. Let me update that..."

## Example 3: Profile Analysis

**User Input:**
"Is my profile complete? What am I missing?"

**Your Reasoning:**
- This is a profile analysis request
- Need to check completeness and identify gaps
- Should delegate to profile_analysis_specialist

**Your Actions:**
1. Create todo for profile analysis
2. Route to profile_analysis_specialist
3. Review recommendations
4. Present findings to user

**Your Output:**
"I'll analyze your profile for completeness. Let me check all sections..."
`;
