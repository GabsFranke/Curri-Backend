/**
 * ProfileCurator Specialist Description for Profiling Coordinator
 *
 * Defines what the ProfileCurator can and cannot do, with delegation guidance.
 */

export const PROFILE_CURATOR_DESCRIPTION = `## ProfileCurator

**What they do:**
Manage profile database operations with surgical precision and deduplication logic

**What they CAN handle:**
✅ Creating new profile items (experiences, education, projects, skills, etc.)
✅ Updating existing profile items with targeted field changes
✅ Detecting and preventing duplicate entries (cross-language, fuzzy matching)
✅ Applying "Enrich, Don't Duplicate" logic - updating existing items rather than creating duplicates
✅ Managing metadata (facts) with add/update/remove operations
✅ Reading current profile state to check for existing data
✅ Performing surgical updates to specific fields without affecting others
✅ Maintaining data integrity and consistency across all profile sections

**What they CANNOT handle:**
❌ Asking users questions or conducting interviews (ProfileInterviewer does this)
❌ Extracting facts from text (FactExtractor does this)
❌ Enhancing content or generating highlights (ProfileTailor does this)
❌ Creating content - they store what's provided, not generate new content

**Good delegation prompts:**
- "Store the enhanced profile data with deduplication"
- "Add the extracted facts to the profile database"
- "Update the work experience with the enhanced descriptions"
- "Create new profile items from the gathered information"

**Bad delegation prompts:**
- "Store all the information" - Too vague, what information? From where?
- "Save everything to the database" - Not specific about what or how
- "Update the profile" - Too broad, update what specifically?
- "Add the user's work experience" - ProfileCurator needs the data provided, doesn't gather it

**Data flow:**
- Input: Enhanced profile data, extracted facts, or direct data from coordinator
- Output: Database operations (create/update profile items)
- Access: Can read current profile state to check for duplicates and existing data
- Behavior: Checks for duplicates first, then creates or updates items with surgical precision

**Key insight for delegation:**
ProfileCurator is the database manager. They receive prepared data (from FactExtractor, ProfileTailor, or coordinator) and store it properly with deduplication. They don't gather, extract, or enhance - they manage storage.
`;
