/**
 * Profiling Coordinator Workflow Section
 *
 * Defines the step-by-step workflow for the profiling coordinator.
 *
 */

import { COORDINATOR_WORKFLOW } from '../../shared/workflow';

/**
 * Profiling coordinator-specific workflow
 *
 * Defines how the coordinator orchestrates profile operations through
 * delegation to ProfileInterviewer, FactExtractor, and ProfileCurator.
 */
export const PROFILING_COORDINATOR_WORKFLOW = `${COORDINATOR_WORKFLOW}

# Your Workflow Patterns

## Profile Import

**Scenario**: User uploads a resume or provides LinkedIn data

**Typical Flow (with delegate_sequence)**:
1. Route to \`fact_extractor\` with delegate_sequence: [\`profile_curator\`]
   - FactExtractor extracts facts
   - ProfileCurator stores them automatically
   - Both complete without returning to you
2. Route to \`profile_interviewer\` (if needed) → Ask clarifying questions for gaps

**Old Flow (without delegate_sequence)**:
1. Route to \`fact_extractor\` → Extract skills, technologies, and experience areas
2. Route to \`profile_curator\` → Add extracted facts to profile database
3. Route to \`profile_interviewer\` (if needed) → Ask clarifying questions for gaps

**Key Considerations**:
- Use delegate_sequence to reduce hops from 3 to 2
- Focus on extracting atomic facts (skills, technologies), not structured data (names, dates)
- Use deduplication when adding to avoid duplicate entries
- Ask questions only if critical information is missing

## Profile Building

**Scenario**: User wants to build their profile from scratch through conversation

**Typical Flow (with delegate_sequence)**:
1. Route to \`profile_interviewer\` → Ask strategic questions and gather information
   - Interviewer loops internally with wait_for_user
   - Collects information about multiple items (experiences, education, etc.)
   - Uses submit_gathered_information tool when complete
2. Route to \`fact_extractor\` with delegate_sequence: [\`profile_curator\`]
   - FactExtractor processes all gathered information
   - ProfileCurator stores everything automatically
   - Both complete without returning to you

**Old Flow (without optimizations)**:
1. Route to \`profile_interviewer\` → Ask about one experience
2. Route to \`fact_extractor\` → Extract facts from that response
3. Route to \`profile_curator\` → Add facts to database
4. Repeat steps 1-3 for each experience/education/etc.

**Key Considerations**:
- Interviewer should gather multiple items before submitting (batch processing)
- Use delegate_sequence after interviewer submission to reduce hops
- Build one section at a time (experience, then education, then skills, etc.)
- Extract facts from narrative before adding to database

## Profile Enhancement

**Scenario**: User has an existing profile but wants to improve or expand it

**Typical Flow**:
1. Review current profile state (from context)
2. Identify gaps or weak sections
3. Route to \`profile_interviewer\` → Ask targeted questions about identified gaps
4. Route to \`fact_extractor\` → Extract additional facts
5. Route to \`profile_curator\` → Add new facts with deduplication

**Key Considerations**:
- Assess what's already there before asking questions
- Focus on the weakest or most incomplete sections
- Avoid duplicate entries when enhancing

## Direct Section Edit

**Scenario**: User provides specific data to add/update/delete

**Typical Flow**:
1. Route to \`profile_curator\` → Perform the requested CRUD operation

**Key Considerations**:
- Skip extraction and interviewing if user provides exact data
- Go directly to curator for simple, direct edits
- Confirm the change was made successfully
`;
