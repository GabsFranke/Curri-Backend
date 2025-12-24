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
 * delegation to ProfileInterviewer, FactExtractor, ProfileTailor, and ProfileCurator.
 */
export const PROFILING_COORDINATOR_WORKFLOW = `${COORDINATOR_WORKFLOW}

# Data Flow Patterns

ProfileTailor is **optional** - use it when content quality matters. Here are the common flows:

## Flow 1: Full Enhancement Pipeline (Recommended for Imports)
\`\`\`
File/PDF → FactExtractor → ProfileTailor → ProfileCurator → Database
 (data)       (facts)      (enhancement)     (storage)
\`\`\`
**When**: First-time resume/LinkedIn import where quality matters
**Why**: Extract facts, enhance descriptions, generate highlights, then store

## Flow 2: Quick Data Entry (No Enhancement)
\`\`\`
ProfileInterviewer → ProfileCurator → Database
    (data)              (storage)
\`\`\`
**When**: User provides simple, direct data that doesn't need enhancement
**Why**: Skip extraction and enhancement for speed

## Flow 3: Facts Only (Enhancement Later)
\`\`\`
File/PDF → FactExtractor → ProfileCurator → Database
 (data)       (facts)         (storage)
\`\`\`
**When**: Quick import, user will enhance later
**Why**: Extract and store facts quickly, defer enhancement

## Flow 4: Quality Audit (Enhancement Only)
\`\`\`
Database → ProfileTailor → ProfileCurator → Database
(existing)  (enhancement)     (update)
\`\`\`
**When**: User asks to "improve my profile" or "review quality"
**Why**: Enhance existing content without re-extracting facts

## Flow 5: Conversational Build with Enhancement
\`\`\`
ProfileInterviewer → FactExtractor → ProfileTailor → ProfileCurator → Database
    (data)              (facts)      (enhancement)     (storage)
\`\`\`
**When**: Building profile through conversation, quality matters
**Why**: Gather info, extract facts, enhance content, then store

# Your Workflow Patterns

## Profile Import

**Scenario**: User uploads a resume or provides LinkedIn data

**Recommended Flow (with enhancement)**:
1. Route to \`fact_extractor\` with delegate_sequence: [\`profile_tailor\`, \`profile_curator\`]
   - FactExtractor extracts facts
   - ProfileTailor enhances descriptions and generates highlights
   - ProfileCurator stores enhanced data
   - All complete without returning to you
2. Route to \`profile_interviewer\` (if needed) → Ask clarifying questions for gaps

**Quick Flow (without enhancement)**:
1. Route to \`fact_extractor\` with delegate_sequence: [\`profile_curator\`]
   - FactExtractor extracts facts
   - ProfileCurator stores them directly
   - Both complete without returning to you

**Key Considerations**:
- Use ProfileTailor for first imports to ensure quality
- Use delegate_sequence to reduce coordinator hops
- Focus on extracting atomic facts (skills, technologies), not structured data (names, dates)
- Use deduplication when adding to avoid duplicate entries
- Ask questions only if critical information is missing

## Profile Building

**Scenario**: User wants to build their profile from scratch through conversation

**Recommended Flow (with enhancement)**:
1. Route to \`profile_interviewer\` → Ask strategic questions and gather information
   - Interviewer loops internally with wait_for_user
   - Collects information about multiple items (experiences, education, etc.)
   - Uses submit_gathered_information tool when complete
2. Route to \`fact_extractor\` with delegate_sequence: [\`profile_tailor\`, \`profile_curator\`]
   - FactExtractor processes all gathered information
   - ProfileTailor enhances content quality
   - ProfileCurator stores everything automatically
   - All complete without returning to you

**Quick Flow (without enhancement)**:
1. Route to \`profile_interviewer\` → Gather information
2. Route to \`fact_extractor\` with delegate_sequence: [\`profile_curator\`]
   - Skip ProfileTailor for speed

**Key Considerations**:
- Interviewer should gather multiple items before submitting (batch processing)
- Use delegate_sequence with ProfileTailor for quality results
- Build one section at a time (experience, then education, then skills, etc.)
- Extract facts from narrative before adding to database

## Profile Enhancement

**Scenario**: User has an existing profile but wants to improve or expand it

**Quality Improvement Flow**:
1. Review current profile state (from context)
2. Route to \`profile_tailor\` with delegate_sequence: [\`profile_curator\`]
   - ProfileTailor enhances descriptions and generates highlights
   - ProfileCurator updates the database
   - Both complete without returning to you

**Gap Filling Flow**:
1. Review current profile state (from context)
2. Identify gaps or weak sections
3. Route to \`profile_interviewer\` → Ask targeted questions about identified gaps
4. Route to \`fact_extractor\` with delegate_sequence: [\`profile_tailor\`, \`profile_curator\`]
   - Extract facts, enhance content, store updates

**Key Considerations**:
- Use ProfileTailor alone for quality improvements on existing content
- Use full pipeline (interviewer → extractor → tailor → curator) for filling gaps
- Assess what's already there before asking questions
- Focus on the weakest or most incomplete sections
- Avoid duplicate entries when enhancing

## Quality Audit

**Scenario**: User asks "review my profile" or "check quality"

**Typical Flow**:
1. Review current profile state (from context)
2. Route to \`profile_tailor\` → Analyze quality and suggest improvements
   - ProfileTailor identifies weak descriptions, missing highlights, inconsistencies
   - Presents recommendations to user
3. If user approves, route to \`profile_tailor\` with delegate_sequence: [\`profile_curator\`]
   - Apply enhancements and store updates

**Key Considerations**:
- ProfileTailor can analyze without making changes
- Get user approval before applying bulk enhancements
- Focus on high-impact improvements first

## Direct Section Edit

**Scenario**: User provides specific data to add/update/delete

**Typical Flow**:
1. Route to \`profile_curator\` → Perform the requested CRUD operation

**Key Considerations**:
- Skip extraction and interviewing if user provides exact data
- Go directly to curator for simple, direct edits
- Confirm the change was made successfully
`;
